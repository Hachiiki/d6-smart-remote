import { Power, WifiOff } from 'lucide-react';
import type { LiveActivity } from '@/lib/activity';
import { formatDuration } from '@/lib/format';

export function TvScreen({ activity, online, onPower }: { activity: LiveActivity; online: boolean; onPower: () => void }) {
  const app = activity.foreground?.label ?? activity.foreground?.packageName;
  const resting = online && activity.screenOn === false;
  const has = activity.onMs + activity.restMs > 0;
  const stats = [
    ['Watched today', has ? formatDuration(activity.onMs) : 'No data'],
    ['Screen off', has ? formatDuration(activity.restMs) : 'No data'],
    ['This session', online && activity.screenOn !== null ? formatDuration(activity.sessionMs) : 'No data'],
  ];
  return (
    <section aria-label="TV status">
      <div className={`tv ${online && !resting ? 'tv-on' : ''}`}>
        {!online && <WifiOff className="h-8 w-8 text-warn" aria-hidden />}
        <p className="text-base text-muted">{!online ? 'Your TV is offline' : resting ? 'Screen is off' : 'Now on screen'}</p>
        <p className="break-words text-3xl font-bold sm:text-4xl">
          {!online ? 'Open D6 Remote on the TV' : resting ? 'Resting' : (app ?? 'Nothing detected')}
        </p>
        <button type="button" onClick={onPower} className="tv-power">
          <Power className="h-5 w-5" aria-hidden /> Power options
        </button>
      </div>
      <div className="tv-foot" aria-hidden />
      <dl className="stats">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
