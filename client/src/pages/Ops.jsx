import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { smoothPath, grouped, clock } from '@nexus/shared';
import { api } from '../api/index.js';
import { useChat } from '../state/chat.jsx';
import { IconChat, IconActivity, IconSend, IconZap, IconLayers, IconServer, IconFile, IconBack, IconClock } from '../components/Icons.jsx';

const POLL_MS = 2000;

function Kpi({ label, value, sub, subTone, icon }) {
  return (
    <div className="kpi">
      <div className="kpi-top">
        <span>{label}</span>
        <span className="kpi-icon">{icon}</span>
      </div>
      <div className="kpi-value">{value}</div>
      <div className={`kpi-sub${subTone ? ` is-${subTone}` : ''}`}>{sub}</div>
    </div>
  );
}

/** Throughput chart: inbound as a filled curve, outbound as a dashed line. */
function ThroughputChart({ inbound, outbound }) {
  const W = 760;
  const H = 280;
  const pad = { l: 8, r: 8, t: 16, b: 12 };
  // Scale between a floor slightly under the minimum and a ceiling above the maximum,
  // so the trend stays readable instead of flattening against a zero baseline.
  const all = inbound.concat(outbound);
  const hi = Math.max(1, ...all) * 1.08;
  const lo = Math.min(...all) * 0.8;
  const span = Math.max(1, hi - lo);
  const toPts = (arr) => arr.map((v, i) => [pad.l + (i / (arr.length - 1)) * (W - pad.l - pad.r), H - pad.b - ((v - lo) / span) * (H - pad.t - pad.b)]);
  const inPts = toPts(inbound);
  const outPts = toPts(outbound);
  const inLine = smoothPath(inPts);
  const area = `${inLine} L${inPts[inPts.length - 1][0]},${H - pad.b} L${inPts[0][0]},${H - pad.b} Z`;
  return (
    <svg className="throughput" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Пропускная способность за последнюю минуту">
      <defs>
        <linearGradient id="tp-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a855f7" stopOpacity="0.5" />
          <stop offset="1" stopColor="#a855f7" stopOpacity="0" />
        </linearGradient>
        {/* Smooth curves can overshoot around spikes; keep them inside the plot area. */}
        <clipPath id="tp-clip">
          <rect x="0" y="0" width={W} height={H - pad.b + 1} />
        </clipPath>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W} y1={pad.t + f * (H - pad.t - pad.b)} y2={pad.t + f * (H - pad.t - pad.b)} className="grid" />
      ))}
      <g clipPath="url(#tp-clip)">
        <path d={area} fill="url(#tp-fill)" />
        <path d={inLine} className="line-in" />
        <path d={smoothPath(outPts)} className="line-out" />
      </g>
    </svg>
  );
}

export function Ops() {
  const { ping } = useChat();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [rtt, setRtt] = useState(null);
  const prevConnections = useRef(null);
  const [delta, setDelta] = useState(0);

  useEffect(() => {
    let alive = true;
    async function tick() {
      try {
        const d = await api.ops();
        if (!alive) return;
        if (prevConnections.current != null) setDelta(d.connections - prevConnections.current);
        prevConnections.current = d.connections;
        setData(d);
        setError('');
        const ms = await ping();
        if (alive && ms != null) setRtt(ms);
      } catch (err) {
        if (alive) setError(err.message);
      }
    }
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ping]);

  // Overloaded nodes get a yellow dot; the cluster is unhealthy only when a node is down.
  const healthy = data && data.nodes.length > 0 && data.nodes.every((n) => n.status !== 'down');
  const maxConn = data ? Math.max(1, ...data.nodes.map((n) => n.connections)) : 1;

  return (
    <div className="ops">
      <aside className="ops-nav">
        <div className="ops-brand">
          <span className="rail-logo small">
            <IconChat size={18} />
          </span>
          Nexus Ops
        </div>
        <span className="ops-nav-label">Мониторинг</span>
        <a href="#kpi" className="ops-link">
          <IconActivity size={18} /> Обзор
        </a>
        <a href="#throughput" className="ops-link is-active">
          <IconZap size={18} /> Соединения
        </a>
        <a href="#nodes" className="ops-link">
          <IconServer size={18} /> Узлы
        </a>
        <a href="#log" className="ops-link">
          <IconFile size={18} /> Логи
        </a>
        <span className="ops-nav-label">Приложение</span>
        <Link to="/" className="ops-link">
          <IconBack size={18} /> К чатам
        </Link>
      </aside>

      <main className="ops-main">
        <header className="ops-head">
          <div>
            <h1>WebSocket-кластер</h1>
            <p>
              Socket.io · Redis adapter · {data ? data.nodes.length : '—'} {data && data.nodes.length === 1 ? 'узел' : data && data.nodes.length < 5 ? 'узла' : 'узлов'}
              {data?.simulated && <span className="sim-badge">демо-данные</span>}
            </p>
          </div>
          <div className="ops-head-right">
            <span className={`health${healthy ? '' : ' is-warn'}`}>
              <span className="dot" /> {data ? (healthy ? 'Все системы в норме' : 'Узел недоступен') : 'Загрузка…'}
            </span>
            <span className="rtt" title="Время отклика вашего соединения (ping через Socket.io)">
              <IconClock size={15} /> RTT {rtt != null ? `${Math.round(rtt)} мс` : '—'}
            </span>
          </div>
        </header>

        {error && <p className="form-error">{error}</p>}

        {data && (
          <>
            <section className="kpis" id="kpi">
              <Kpi
                label="Активные соединения"
                value={grouped(data.connections)}
                sub={delta ? `${delta > 0 ? '▲' : '▼'} ${grouped(Math.abs(delta))} за ${POLL_MS / 1000} с` : `${data.onlineUsers} пользователей в сети`}
                subTone={delta > 0 ? 'up' : delta < 0 ? 'down' : null}
                icon={<IconActivity size={17} />}
              />
              <Kpi label="Сообщений / сек" value={grouped(data.messagesPerSec)} sub={`пик ${grouped(data.messagesPeak)}`} icon={<IconSend size={17} />} />
              <Kpi
                label="Задержка p99"
                value={`${data.latencyP99 ? data.latencyP99.toFixed(data.latencyP99 < 10 ? 1 : 0) : 0} мс`}
                sub={`p50 ${data.latencyP50.toFixed(1)} мс`}
                subTone="up"
                icon={<IconZap size={17} />}
              />
              <Kpi label="Память Redis" value={`${grouped(data.redisMemoryMb)} МБ`} sub={`пик ${grouped(data.redisPeakMb)} МБ`} icon={<IconLayers size={17} />} />
            </section>

            <section className="ops-grid">
              <div className="panel" id="throughput">
                <div className="panel-head">
                  <h2>Пропускная способность</h2>
                  <span className="legend">
                    <i className="lg-in" /> входящие <i className="lg-out" /> исходящие
                  </span>
                </div>
                <ThroughputChart inbound={data.throughput.inbound} outbound={data.throughput.outbound} />
                <p className="panel-foot">последние 60 секунд · сообщения и доставки в секунду</p>
              </div>

              <div className="panel" id="nodes">
                <div className="panel-head">
                  <h2>Узлы кластера</h2>
                </div>
                <ul className="nodes">
                  {data.nodes.map((n) => (
                    <li key={n.id} title={`CPU ${n.cpu}% · ${n.memMb} МБ · аптайм ${Math.round(n.uptimeSec / 3600)} ч`}>
                      <span className={`dot is-${n.status}`} />
                      <code>{n.id}</code>
                      <span className="bar">
                        <span style={{ width: `${(n.connections / maxConn) * 78 + 4}%` }} />
                      </span>
                      <span className="num">{grouped(n.connections)}</span>
                    </li>
                  ))}
                  {!data.nodes.length && <li className="details-muted">Нет активных узлов</li>}
                </ul>
              </div>
            </section>

            <section className="panel log" id="log">
              <div className="panel-head">
                <h2>Журнал событий</h2>
                <span className="muted">tail -f</span>
              </div>
              <ul>
                {data.log.map((l) => (
                  <li key={l.id}>
                    <span className="log-time">{clock(l.ts)}:{String(new Date(l.ts).getSeconds()).padStart(2, '0')}</span>
                    <span className={`log-level is-${l.level.toLowerCase()}`}>{l.level}</span>
                    <span className="log-src">{l.source}</span>
                    <span className="log-text">· {l.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
