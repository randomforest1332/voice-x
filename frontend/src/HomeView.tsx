import type { User } from '@supabase/supabase-js';
import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Label,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Call, api } from './api';
import { Icon } from './Icon';
import type { View } from './NavRail';

const AXIS = '#8c8c95';
const GRID = '#232327';
const ACCENT = '#e7e7ea';
const STATUS_COLORS: Record<string, string> = {
  ended: '#f4f4f5',
  active: '#9a9aa0',
  error: '#ff5a5a',
  created: '#5b5b63',
};
// Monochrome ramp, matching the console's grayscale palette.
const AGENT_COLORS = ['#f4f4f5', '#c7c7cc', '#9a9aa0', '#6e6e75', '#4a4a50', '#34343a'];

const tooltipStyle = {
  background: '#18181b',
  border: '1px solid #303036',
  borderRadius: 10,
  color: '#f4f4f5',
  fontSize: 12,
};

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function HomeView({
  user,
  agentCount,
  onNavigate,
  onStartTour,
}: {
  user: User;
  agentCount: number;
  onNavigate: (view: View) => void;
  onStartTour?: () => void;
}) {
  const greeting = user.email ? user.email.split('@')[0] : 'there';
  const [calls, setCalls] = useState<Call[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api
      .listCalls()
      .then((c) => {
        if (!cancelled) setCalls(c);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const stats = useMemo(() => {
    const withDuration = calls.filter((c) => c.durationSeconds != null);
    const totalTalk = withDuration.reduce((sum, c) => sum + (c.durationSeconds ?? 0), 0);
    const avgDuration = withDuration.length
      ? totalTalk / withDuration.length
      : 0;

    const scores = calls.flatMap((c) => c.evaluations.map((e) => e.score));
    const avgScore = scores.length
      ? scores.reduce((a, b) => a + b, 0) / scores.length
      : null;

    return {
      totalCalls: calls.length,
      avgDuration,
      totalTalk,
      avgScore,
    };
  }, [calls]);

  const perDay = useMemo(() => {
    const buckets = new Map<string, number>();
    const days: { key: string; label: string }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = d.toDateString();
      buckets.set(key, 0);
      days.push({
        key,
        label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      });
    }
    for (const c of calls) {
      const key = new Date(c.createdAt).toDateString();
      if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    return days.map((d) => ({ label: d.label, calls: buckets.get(d.key) ?? 0 }));
  }, [calls]);

  const perAgent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of calls) {
      const name = c.agentName ?? 'Unknown';
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [calls]);

  const byStatus = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of calls) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
    return [...counts.entries()].map(([name, value]) => ({ name, value }));
  }, [calls]);

  const hasCalls = calls.length > 0;

  return (
    <div className="view">
      <div className="view-head">
        <h1>Welcome back, {greeting}</h1>
        <div className="view-head-actions">
          {onStartTour && (
            <button className="ghost small" onClick={onStartTour}>
              Take a tour
            </button>
          )}
          <button className="ghost small" onClick={() => onNavigate('agents')}>
            Go to Agents
          </button>
        </div>
      </div>
      <p className="muted">
        An overview of your voice agents, calls, and outcomes.
      </p>

      <div className="stat-grid">
        <StatCard label="Total calls" value={loading ? '—' : String(stats.totalCalls)} />
        <StatCard label="Assistants" value={String(agentCount)} />
        <StatCard
          label="Avg. call length"
          value={hasCalls ? formatDuration(stats.avgDuration) : '—'}
        />
        <StatCard
          label="Avg. success score"
          value={stats.avgScore != null ? `${stats.avgScore.toFixed(1)}/10` : '—'}
          accent={
            stats.avgScore == null
              ? undefined
              : stats.avgScore >= 8
                ? 'good'
                : stats.avgScore >= 5
                  ? 'ok'
                  : 'bad'
          }
        />
      </div>

      <div className="chart-grid">
        <section className="chart-card chart-wide">
          <div className="chart-card-head">
            <h3>Calls over the last 14 days</h3>
            {hasCalls && (
              <span className="chart-meta">{stats.totalCalls} total</span>
            )}
          </div>
          {hasCalls ? (
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={perDay} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="callsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={ACCENT} stopOpacity={0.45} />
                    <stop offset="100%" stopColor={ACCENT} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke={AXIS}
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: GRID }}
                  minTickGap={20}
                />
                <YAxis stroke={AXIS} fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} width={28} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ stroke: GRID }} />
                <Area
                  type="monotone"
                  dataKey="calls"
                  stroke={ACCENT}
                  strokeWidth={2.5}
                  fill="url(#callsFill)"
                  dot={{ r: 2, fill: ACCENT, strokeWidth: 0 }}
                  activeDot={{ r: 4 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <ChartEmpty loading={loading} />
          )}
        </section>

        <section className="chart-card">
          <div className="chart-card-head">
            <h3>Calls by status</h3>
          </div>
          {hasCalls ? (
            <div className="donut-wrap">
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie
                    data={byStatus}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={62}
                    outerRadius={92}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {byStatus.map((s) => (
                      <Cell key={s.name} fill={STATUS_COLORS[s.name] ?? '#8c8c95'} />
                    ))}
                    <Label
                      position="center"
                      content={({ viewBox }) => {
                        const vb = viewBox as { cx: number; cy: number };
                        return (
                          <text textAnchor="middle" dominantBaseline="central">
                            <tspan x={vb.cx} dy="-4" fontSize="26" fontWeight="700" fill="#f4f4f5">
                              {stats.totalCalls}
                            </tspan>
                            <tspan x={vb.cx} dy="20" fontSize="11" fill="#8c8c95">
                              calls
                            </tspan>
                          </text>
                        );
                      }}
                    />
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
              <div className="legend">
                {byStatus.map((s) => (
                  <span key={s.name} className="legend-item">
                    <span
                      className="legend-dot"
                      style={{ background: STATUS_COLORS[s.name] ?? '#8c8c95' }}
                    />
                    {s.name} ({s.value})
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <ChartEmpty loading={loading} />
          )}
        </section>

        <section className="chart-card">
          <div className="chart-card-head">
            <h3>Calls per agent</h3>
          </div>
          {hasCalls ? (
            <ResponsiveContainer width="100%" height={232}>
              <BarChart data={perAgent} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="name" stroke={AXIS} fontSize={11} tickLine={false} axisLine={{ stroke: GRID }} interval={0} />
                <YAxis stroke={AXIS} fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} width={28} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {perAgent.map((a, i) => (
                    <Cell key={a.name} fill={AGENT_COLORS[i % AGENT_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <ChartEmpty loading={loading} />
          )}
        </section>

        <section className="chart-card chart-wide">
          <div className="quicklinks">
            <button className="quicklink" onClick={() => onNavigate('history')}>
              <span className="quicklink-ic"><Icon name="history" size={16} /></span>
              <span className="quicklink-text">
                <span>Call History</span>
                <span className="muted">Recordings, transcripts & scores</span>
              </span>
            </button>
            <button className="quicklink" onClick={() => onNavigate('numbers')}>
              <span className="quicklink-ic"><Icon name="phone" size={16} /></span>
              <span className="quicklink-text">
                <span>Phone Numbers</span>
                <span className="muted">Connect a number to an agent</span>
              </span>
            </button>
            <button className="quicklink" onClick={() => onNavigate('settings')}>
              <span className="quicklink-ic"><Icon name="settings" size={16} /></span>
              <span className="quicklink-text">
                <span>Settings</span>
                <span className="muted">Account & preferences</span>
              </span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: 'good' | 'ok' | 'bad';
}) {
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <span className={`stat-value${accent ? ` ${accent}` : ''}`}>{value}</span>
    </div>
  );
}

function ChartEmpty({ loading }: { loading: boolean }) {
  return (
    <div className="chart-empty">{loading ? 'Loading…' : 'No call data yet.'}</div>
  );
}
