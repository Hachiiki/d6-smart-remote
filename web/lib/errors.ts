import type { CommandResultPayload } from '@d6/protocol';

const HINTS: Record<string, string> = {
  ACCESSIBILITY_NOT_ENABLED:
    "Turn on D6 Remote Control in the TV's Settings > Accessibility, then try again.",
  ACTION_FAILED:
    "The app on screen did not accept the focus move or click. Some apps, video players and games ignore D-pad focus.",
  LAUNCH_NOT_CONFIRMED:
    'Android may have blocked the background launch. Enable the D6 Remote accessibility service and try again.',
  APP_NOT_FOUND: 'That app is not installed on the D6.',
  UNSUPPORTED:
    'This action needs system-level permission that a third-party APK does not have.',
  POWER_OFF_REQUIRES_SYSTEM:
    'A third-party APK cannot power off the D6 or the television. Use the TV power button or HDMI-CEC remote.',
  SLEEP_REQUIRES_SYSTEM:
    'A third-party APK cannot put the D6 into deep sleep. Use the TV remote or the D6 power button.',
  VOLUME_UNAVAILABLE:
    'The D6 did not change the media volume. It may use fixed volume or HDMI-CEC volume.',
  NAV_NO_WINDOW:
    'Nothing on screen can be navigated right now (lock screen, video overlay, or the screen is off).',
  NAV_NO_FOCUS:
    'This screen has no focused item — likely a game or video surface that does not support D-pad focus.',
  DEVICE_OFFLINE:
    'The D6 is offline. Open the D6 Remote app on the TV and check its connection.',
  TIMEOUT: 'The D6 did not respond in time.',
  AUTH_FAILED: 'Pairing expired. Pair the D6 again.',
  PERMISSION_DENIED: 'Android denied the operation.',
  NOTIFICATION_BLOCKED:
    'Notifications for D6 Remote are turned off on the TV. Open the D6 Remote app once and allow notifications, then retry.',
};

export function errorMessage(result: CommandResultPayload): string {
  const hint = result.code ? HINTS[result.code] : undefined;
  return hint ? `${result.message} ${hint}` : result.message;
}

export function errorFromUnknown(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong';
}
