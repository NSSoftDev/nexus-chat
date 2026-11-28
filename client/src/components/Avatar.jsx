import { initials, gradientFor } from '@nexus/shared';
import { IconHash } from './Icons.jsx';

/** Round gradient avatar with initials and an optional online dot. */
export function Avatar({ user, size = 40, online = false }) {
  const [a, b] = gradientFor(user?.id || '?');
  return (
    <span className="avatar" style={{ width: size, height: size, background: `linear-gradient(135deg, ${a}, ${b})`, fontSize: Math.max(10, size * 0.32) }}>
      {user?.bot ? '⚙' : initials(user?.name || '?')}
      {online && <span className="avatar-dot" aria-label="в сети" />}
    </span>
  );
}

/** Square tile with "#" for channels. */
export function ChannelIcon({ size = 44 }) {
  return (
    <span className="channel-icon" style={{ width: size, height: size }}>
      <IconHash size={size * 0.45} />
    </span>
  );
}
