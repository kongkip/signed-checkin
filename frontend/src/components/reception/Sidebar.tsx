import type { AppConfig } from '../../lib/api';
import { cn } from '../../lib/cn';
import { Brand } from '../ui/Brand';
import { Button } from '../ui/Button';
import {
  HistoryIcon,
  ListIcon,
  LogOutIcon,
  UserIcon,
} from '../ui/icons';

function modeValue(mode: 'mock' | 'live', ready: boolean): string {
  if (mode !== 'live') return 'Practice (mock)';
  return ready ? 'Live' : 'Live · not configured';
}

/** Desktop sidebar: brand, navigation with attention count, mode strip, account. */
export function Sidebar({
  view,
  onViewChange,
  attentionCount,
  totalActive,
  config,
  username,
  onSignOut,
  className,
}: {
  view: 'requests' | 'history';
  onViewChange: (view: 'requests' | 'history') => void;
  attentionCount: number;
  totalActive: number;
  config: AppConfig;
  username: string;
  onSignOut: () => void;
  className?: string;
}) {
  const navBase =
    'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold transition-colors';
  return (
    <aside
      className={cn(
        'w-60 shrink-0 flex-col border-r border-line bg-surface',
        className,
      )}
      aria-label="Reception navigation"
    >
      <div className="border-b border-line px-4 py-4">
        <Brand size="sm" subtitle="Reception workspace" />
      </div>

      <nav aria-label="Views" className="flex-1 space-y-1 overflow-y-auto p-3">
        <button
          type="button"
          onClick={() => onViewChange('requests')}
          aria-current={view === 'requests' ? 'page' : undefined}
          className={cn(
            navBase,
            view === 'requests'
              ? 'bg-primary-soft text-primary'
              : 'text-ink-secondary hover:bg-sage-soft',
          )}
        >
          <ListIcon className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">Requests</span>
          {attentionCount > 0 && (
            <span
              className="rounded-full bg-amber px-2 py-0.5 text-xs font-bold text-white"
              title={`${attentionCount} need attention`}
            >
              {attentionCount}
              <span className="sr-only"> need attention</span>
            </span>
          )}
          {attentionCount === 0 && totalActive > 0 && (
            <span className="text-xs font-semibold text-ink-muted">{totalActive}</span>
          )}
        </button>
        <button
          type="button"
          onClick={() => onViewChange('history')}
          aria-current={view === 'history' ? 'page' : undefined}
          className={cn(
            navBase,
            view === 'history'
              ? 'bg-primary-soft text-primary'
              : 'text-ink-secondary hover:bg-sage-soft',
          )}
        >
          <HistoryIcon className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">History</span>
        </button>
      </nav>

      <div className="space-y-3 border-t border-line p-3">
        <div className="rounded-xl border border-line bg-canvas p-3 text-xs">
          <p className="font-bold uppercase tracking-wider text-ink-muted">Active modes</p>
          <dl className="mt-2 space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-ink-secondary">Translation</dt>
              <dd className="text-right font-semibold text-ink">
                {modeValue(config.recognition_mode, config.live_ready)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-ink-secondary">Avatar video</dt>
              <dd className="text-right font-semibold text-ink">
                {modeValue(config.avatar_mode, config.avatar_ready)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="flex items-center gap-2 px-1 text-sm">
          <UserIcon className="h-4 w-4 shrink-0 text-ink-muted" />
          <span className="min-w-0 truncate font-semibold text-ink" title={username}>
            {username}
          </span>
        </div>
        <Button
          variant="secondary"
          size="md"
          fullWidth
          onClick={onSignOut}
          icon={<LogOutIcon className="h-5 w-5" />}
        >
          Sign out
        </Button>
      </div>
    </aside>
  );
}
