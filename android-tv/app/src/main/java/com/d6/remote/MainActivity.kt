package com.d6.remote

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {
    private lateinit var settings: SettingsStore
    private var service: RemoteService? = null
    private var bound = false
    private val handler = Handler(Looper.getMainLooper())

    private lateinit var textStatus: TextView
    private lateinit var textStatusDetail: TextView
    private lateinit var textPairingHint: TextView
    private lateinit var textPairingCode: TextView
    private lateinit var textPairingExpiry: TextView
    private lateinit var textVolume: TextView
    private lateinit var textDeviceInfo: TextView
    private lateinit var textAccessibilityStatus: TextView
    private lateinit var textOverlayDiagnostics: TextView
    private lateinit var textOverlayStatus: TextView
    private lateinit var textWebUrl: TextView
    private lateinit var textLastCommunication: TextView
    private lateinit var textUpdateStatus: TextView
    private lateinit var textUpdateNotes: TextView
    private lateinit var editRelayUrl: EditText
    private lateinit var buttonNewCode: Button
    private lateinit var buttonReset: Button
    private lateinit var buttonCheckUpdate: Button
    private lateinit var buttonInstallUpdate: Button

    private val updateBusy = AtomicBoolean(false)

    @Volatile
    private var pendingRelease: Updater.Release? = null

    private val statusListener = object : RemoteService.StatusListener {
        override fun onStateChanged(state: ConnectionState) {
            runOnUiThread { renderState(state) }
        }

        override fun onVolumeChanged(volume: VolumeState) {
            runOnUiThread { renderVolume(volume) }
        }
    }

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            val localBinder = binder as? RemoteService.LocalBinder ?: return
            service = localBinder.service
            bound = true
            service?.addListener(statusListener)
            updateUi()
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            service?.removeListener(statusListener)
            service = null
        }
    }

    private val tick = object : Runnable {
        override fun run() {
            renderLastCommunication()
            handler.postDelayed(this, 1_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        settings = SettingsStore(this)
        RemoteService.start(this)

        bindViews()
        setupClicks()
        requestNotificationPermission()
        updateUi()
        maybeAutoCheckUpdates()
    }

    override fun onStart() {
        super.onStart()
        val ok = bindService(
            Intent(this, RemoteService::class.java),
            serviceConnection,
            Context.BIND_AUTO_CREATE,
        )
        if (!ok) {
            Toast.makeText(this, R.string.service_unavailable, Toast.LENGTH_LONG).show()
        }
        handler.post(tick)
    }

    override fun onStop() {
        handler.removeCallbacks(tick)
        if (bound) {
            service?.removeListener(statusListener)
            unbindService(serviceConnection)
            bound = false
            service = null
        }
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        updateUi()
    }

    private fun bindViews() {
        textStatus = findViewById(R.id.text_status)
        textStatusDetail = findViewById(R.id.text_status_detail)
        textPairingHint = findViewById(R.id.text_pairing_hint)
        textPairingCode = findViewById(R.id.text_pairing_code)
        textPairingExpiry = findViewById(R.id.text_pairing_expiry)
        textVolume = findViewById(R.id.text_volume)
        textDeviceInfo = findViewById(R.id.text_device_info)
        textAccessibilityStatus = findViewById(R.id.text_accessibility_status)
        textOverlayDiagnostics = findViewById(R.id.text_overlay_diagnostics)
        textOverlayStatus = findViewById(R.id.text_overlay_status)
        textWebUrl = findViewById(R.id.text_web_url)
        textLastCommunication = findViewById(R.id.text_last_communication)
        editRelayUrl = findViewById(R.id.edit_relay_url)
        buttonNewCode = findViewById(R.id.button_new_code)
        buttonReset = findViewById(R.id.button_reset)
        textUpdateStatus = findViewById(R.id.text_update_status)
        textUpdateNotes = findViewById(R.id.text_update_notes)
        buttonCheckUpdate = findViewById(R.id.button_check_update)
        buttonInstallUpdate = findViewById(R.id.button_install_update)
        editRelayUrl.setText(settings.relayUrl)
        renderUpdateIntro()
    }

    private fun setupClicks() {
        findViewById<Button>(R.id.button_new_code).setOnClickListener {
            service?.newPairingCode()
        }
        findViewById<Button>(R.id.button_reset).setOnClickListener { confirmReset() }
        findViewById<Button>(R.id.button_reconnect).setOnClickListener {
            service?.reconnect()
        }
        findViewById<Button>(R.id.button_accessibility).setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        findViewById<Button>(R.id.button_overlay).setOnClickListener { openOverlaySettings() }
        findViewById<Button>(R.id.button_save_url).setOnClickListener { saveRelayUrl() }
        buttonCheckUpdate.setOnClickListener { checkForUpdates(silent = false) }
        buttonInstallUpdate.setOnClickListener { downloadAndInstall() }
        editRelayUrl.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                saveRelayUrl()
                true
            } else {
                false
            }
        }
    }

    private fun requestNotificationPermission() {
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 100)
        }
    }

    // ------------------------------------------------------------------
    // Auto-update from GitHub releases
    // ------------------------------------------------------------------

    private fun renderUpdateIntro() {
        textUpdateStatus.text = getString(R.string.updates_current, BuildConfig.VERSION_NAME)
        textUpdateNotes.visibility = android.view.View.GONE
        buttonInstallUpdate.visibility = android.view.View.GONE
    }

    private fun maybeAutoCheckUpdates() {
        val lastCheck = settings.lastUpdateCheckMs
        if (lastCheck > 0 &&
            System.currentTimeMillis() - lastCheck < Updater.AUTO_CHECK_INTERVAL_MS
        ) {
            // Show the cached result of the last automatic check, if any.
            val known = settings.latestKnownVersion
            if (known != null && Updater.isNewer(BuildConfig.VERSION_NAME, known)) {
                buttonCheckUpdate.performClick()
            }
            return
        }
        checkForUpdates(silent = true)
    }

    private fun checkForUpdates(silent: Boolean) {
        if (!updateBusy.compareAndSet(false, true)) return
        buttonCheckUpdate.isEnabled = false
        if (!silent) {
            textUpdateStatus.text = getString(R.string.updates_checking)
            textUpdateNotes.visibility = android.view.View.GONE
            buttonInstallUpdate.visibility = android.view.View.GONE
        }
        Thread {
            try {
                val release = Updater.fetchLatest()
                settings.lastUpdateCheckMs = System.currentTimeMillis()
                runOnUiThread { renderUpdateCheck(release, silent) }
            } catch (error: Exception) {
                settings.lastUpdateCheckMs = System.currentTimeMillis()
                runOnUiThread {
                    if (!silent) {
                        textUpdateStatus.text = getString(
                            R.string.updates_check_failed,
                            error.message ?: "network error",
                        )
                    } else {
                        renderUpdateIntro()
                    }
                }
            } finally {
                updateBusy.set(false)
                runOnUiThread { buttonCheckUpdate.isEnabled = true }
            }
        }.start()
    }

    private fun renderUpdateCheck(release: Updater.Release, silent: Boolean) {
        if (Updater.isNewer(BuildConfig.VERSION_NAME, release.version)) {
            pendingRelease = release
            settings.latestKnownVersion = release.version
            textUpdateStatus.text = getString(
                R.string.updates_available,
                release.version,
                release.apkName,
            )
            val details = mutableListOf<String>()
            if (!release.notes.isNullOrBlank()) {
                details.add(getString(R.string.updates_notes, release.notes))
            }
            // Updating from anything older than v1.1.2 crosses the signing
            // change, which Android rejects over an installed app — say so
            // instead of letting the installer fail mysteriously.
            if (Updater.isNewer(BuildConfig.VERSION_NAME, Updater.STABLE_SIGNING_SINCE)) {
                details.add(getString(R.string.updates_reinstall_hint))
            }
            if (details.isEmpty()) {
                textUpdateNotes.visibility = android.view.View.GONE
            } else {
                textUpdateNotes.text = details.joinToString("\n\n")
                textUpdateNotes.visibility = android.view.View.VISIBLE
            }
            buttonInstallUpdate.visibility = android.view.View.VISIBLE
            buttonInstallUpdate.isEnabled = true
        } else {
            pendingRelease = null
            settings.latestKnownVersion = release.version
            textUpdateStatus.text = getString(R.string.updates_up_to_date, release.version)
            textUpdateNotes.visibility = android.view.View.GONE
            buttonInstallUpdate.visibility = android.view.View.GONE
        }
    }

    private fun downloadAndInstall() {
        val release = pendingRelease ?: return
        if (!updateBusy.compareAndSet(false, true)) return
        buttonInstallUpdate.isEnabled = false
        textUpdateStatus.text = getString(R.string.updates_downloading, 0)
        Thread {
            try {
                val directory = getExternalFilesDir("updates")
                    ?: throw IllegalStateException("No writable storage")
                val target = File(directory, "d6-remote-${release.version}.apk")
                val apk = Updater.download(release, target) { percent ->
                    runOnUiThread {
                        textUpdateStatus.text = getString(R.string.updates_downloading, percent)
                    }
                }
                when (Updater.install(this, apk)) {
                    is Updater.InstallStep.NeedsInstallPermission -> {
                        runOnUiThread {
                            textUpdateStatus.text =
                                getString(R.string.updates_install_permission_needed)
                            Toast.makeText(
                                this,
                                R.string.updates_install_permission_needed,
                                Toast.LENGTH_LONG,
                            ).show()
                        }
                        Updater.openInstallPermissionSettings(this)
                    }
                    is Updater.InstallStep.InstallerLaunched -> {
                        runOnUiThread {
                            textUpdateStatus.text = getString(R.string.updates_downloaded)
                        }
                    }
                }
            } catch (error: Exception) {
                runOnUiThread {
                    textUpdateStatus.text = getString(
                        R.string.updates_download_failed,
                        error.message ?: "network error",
                    )
                }
            } finally {
                updateBusy.set(false)
                runOnUiThread { buttonInstallUpdate.isEnabled = true }
            }
        }.start()
    }

    private fun renderState(state: ConnectionState) {
        val label = stateLabel(state)
        textStatus.text = "● $label"
        textStatus.setTextColor(stateColor(state))
        textStatusDetail.text = stateDetail(state)

        if (state is ConnectionState.AwaitingPairing) {
            textPairingCode.text = state.code
            textPairingHint.text =
                if (service?.isPaired == true) {
                    getString(R.string.pairing_add_remote_hint)
                } else {
                    getString(R.string.pairing_hint)
                }
            textPairingExpiry.text = getString(
                R.string.pairing_expires,
                formatExpiry(state.expiresAt),
            )
        } else {
            textPairingCode.text = "—"
            textPairingHint.text =
                if (service?.isPaired == true) {
                    getString(R.string.pairing_paired_hint)
                } else {
                    getString(R.string.pairing_idle_hint)
                }
            textPairingExpiry.text = ""
        }

        val pairedAndConnected =
            state is ConnectionState.Connected && service?.isPaired == true
        buttonNewCode.isEnabled =
            state is ConnectionState.AwaitingPairing || pairedAndConnected
        buttonReset.isEnabled =
            state is ConnectionState.AwaitingPairing || state is ConnectionState.Connected
        renderLastCommunication()
    }

    private fun renderVolume(volume: VolumeState) {
        textVolume.text = if (volume.muted) {
            getString(
                R.string.volume_muted_level,
                volume.percent,
                volume.level,
                volume.max,
            )
        } else {
            getString(
                R.string.volume_level,
                volume.percent,
                volume.level,
                volume.max,
            )
        }
    }

    private fun renderLastCommunication() {
        textLastCommunication.text = getString(
            R.string.last_communication,
            relativeTime(service?.lastCommunicationAt),
        )
    }

    private fun updateUi() {
        val info = DeviceInfo.get(this, "idle", null)
        textDeviceInfo.text = getString(
            R.string.device_info,
            info.model,
            info.androidVersion,
            info.sdkInt,
            info.appVersion,
            shortId(info.deviceId),
        )
        textWebUrl.text = webUrlFromRelay(settings.relayUrl)
        textAccessibilityStatus.text =
            if (RemoteAccessibilityService.isEnabled) {
                getString(R.string.accessibility_enabled)
            } else {
                getString(R.string.accessibility_disabled)
            }
        renderOverlayDiagnostics()
        textOverlayStatus.text =
            if (Settings.canDrawOverlays(this)) {
                getString(R.string.overlay_enabled)
            } else {
                getString(R.string.overlay_disabled)
            }
        renderLastCommunication()
    }

    /**
     * Small overlay delivery diagnostics inside the existing accessibility
     * card: banner availability (verified by a real window attach), the
     * method that delivered the last message, and the last overlay error.
     */
    private fun renderOverlayDiagnostics() {
        val lines = StringBuilder()
        lines.append(
            when (RemoteAccessibilityService.overlayAvailable) {
                true -> getString(R.string.overlay_diag_available)
                false -> getString(
                    R.string.overlay_diag_unavailable,
                    RemoteAccessibilityService.lastOverlayError
                        ?: OverlayDiagnostics.lastOverlayError
                        ?: "unknown error",
                )
                null -> getString(R.string.overlay_diag_unknown)
            }
        )
        lines.append('\n')
        val method = OverlayDiagnostics.lastDeliveryMethod
        lines.append(
            if (method == null) {
                getString(R.string.overlay_diag_never)
            } else {
                getString(
                    R.string.overlay_diag_last,
                    deliveryLabel(method),
                    relativeTime(OverlayDiagnostics.lastDeliveryAt),
                )
            },
        )
        OverlayDiagnostics.lastOverlayError?.let { error ->
            lines.append('\n')
            lines.append(getString(R.string.overlay_diag_error, error))
        }
        textOverlayDiagnostics.text = lines.toString()
    }

    private fun deliveryLabel(method: DeliveryMethod): String = when (method) {
        DeliveryMethod.APP_OVERLAY -> getString(R.string.delivery_app_overlay)
        DeliveryMethod.ACCESSIBILITY_OVERLAY ->
            getString(R.string.delivery_accessibility_overlay)
        DeliveryMethod.NOTIFICATION -> getString(R.string.delivery_notification)
    }

    private fun stateLabel(state: ConnectionState): String = when (state) {
        is ConnectionState.Idle -> getString(R.string.status_idle)
        is ConnectionState.Connecting -> getString(R.string.status_connecting)
        is ConnectionState.AwaitingPairing ->
            if (service?.isPaired == true) {
                getString(R.string.status_adding_remote)
            } else {
                getString(R.string.status_waiting)
            }
        is ConnectionState.Connected ->
            if (service?.isPaired == true) {
                getString(R.string.status_connected)
            } else {
                "Connected"
            }
        is ConnectionState.Reconnecting -> getString(R.string.status_reconnecting)
        is ConnectionState.Error -> getString(R.string.status_error, state.message)
    }

    private fun stateDetail(state: ConnectionState): String = when (state) {
        is ConnectionState.Error -> state.message
        is ConnectionState.Reconnecting ->
            "Retry in ${maxOf(1, state.nextDelayMs / 1_000)} s"
        is ConnectionState.AwaitingPairing ->
            if (service?.isPaired == true) {
                getString(R.string.pairing_add_detail)
            } else {
                getString(R.string.pairing_detail)
            }
        is ConnectionState.Idle -> getString(R.string.status_idle_detail)
        is ConnectionState.Connecting, is ConnectionState.Connected ->
            settings.relayUrl.ifBlank { getString(R.string.relay_url_missing) }
    }

    private fun stateColor(state: ConnectionState): Int = when (state) {
        is ConnectionState.Connected -> ContextCompat.getColor(this, R.color.good)
        is ConnectionState.AwaitingPairing,
        is ConnectionState.Connecting,
        is ConnectionState.Reconnecting,
        -> ContextCompat.getColor(this, R.color.warn)
        is ConnectionState.Error -> ContextCompat.getColor(this, R.color.bad)
        is ConnectionState.Idle -> ContextCompat.getColor(this, R.color.muted)
    }

    private fun formatExpiry(expiresAt: Long): String {
        val remaining = (expiresAt - System.currentTimeMillis()).coerceAtLeast(0)
        val minutes = remaining / 60_000
        val seconds = (remaining % 60_000) / 1_000
        return "%d:%02d".format(minutes, seconds)
    }

    private fun relativeTime(timestamp: Long?): String {
        if (timestamp == null) return getString(R.string.never)
        val diff = (System.currentTimeMillis() - timestamp).coerceAtLeast(0)
        return when {
            diff < 5_000 -> getString(R.string.just_now)
            diff < 60_000 -> "${diff / 1_000}s ago"
            diff < 3_600_000 -> "${diff / 60_000}m ago"
            else -> "${diff / 3_600_000}h ago"
        }
    }

    private fun webUrlFromRelay(relay: String): String {
        if (relay.isBlank()) return getString(R.string.web_url_missing)
        return relay
            .removeSuffix("/ws/device")
            .replaceFirst("wss://", "https://")
            .replaceFirst("ws://", "http://")
    }

    private fun shortId(value: String): String {
        if (value.length <= 14) return value
        return value.take(8) + "…" + value.takeLast(4)
    }

    private fun openOverlaySettings() {
        try {
            startActivity(
                Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName"),
                ),
            )
        } catch (error: ActivityNotFoundException) {
            Toast.makeText(this, R.string.overlay_unavailable, Toast.LENGTH_LONG).show()
        }
    }

    private fun confirmReset() {
        AlertDialog.Builder(this)
            .setTitle(R.string.reset_dialog_title)
            .setMessage(R.string.reset_dialog_message)
            .setPositiveButton(R.string.reset) { _, _ -> service?.resetPairing() }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    private fun saveRelayUrl() {
        val url = editRelayUrl.text?.toString()?.trim().orEmpty()
        val saved = service?.saveRelayUrl(url)
        if (saved == true) {
            textWebUrl.text = webUrlFromRelay(url)
            Toast.makeText(this, R.string.url_saved, Toast.LENGTH_SHORT).show()
        } else if (saved == false) {
            Toast.makeText(this, R.string.invalid_url, Toast.LENGTH_LONG).show()
        } else {
            Toast.makeText(this, R.string.service_unavailable, Toast.LENGTH_LONG).show()
        }
    }
}
