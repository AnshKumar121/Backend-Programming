/**
 * app.jsx  –  Experiment 4: React Update Counter
 * Library Management – Customer Update Tracker
 *
 * This React component connects to the EXP 4 Express server (port 3002)
 * and displays:
 *   • Per-customer update counts (read from count.json via /api/tracker/counts)
 *   • Total update count across all customers
 *   • A thank-you message after each successful update
 *   • A live refresh button to reload counts from the server
 *
 * Served by server.js at:  http://localhost:3002/app
 * Rendered via Babel Standalone (no build step required).
 *
 * count.json structure (written by customerUpdateTracker.js):
 * {
 *   "CUST-1001": 3,
 *   "CUST-1004": 1,
 *   ...
 * }
 */

const API_BASE = 'http://localhost:3002';

// ── Utility: fetch wrapper ────────────────────────────────────────────────────
async function apiFetch(endpoint) {
  const res = await fetch(API_BASE + endpoint, { credentials: 'include' });
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status} from ${endpoint}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

// ── CustomerRow component ─────────────────────────────────────────────────────
function CustomerRow({ customerId, count, highlight }) {
  return (
    <tr style={{ background: highlight ? 'rgba(234,179,8,0.12)' : 'transparent', transition: 'background 0.6s' }}>
      <td style={styles.td}>{customerId}</td>
      <td style={{ ...styles.td, textAlign: 'center', fontWeight: '700', color: '#facc15' }}>{count}</td>
      <td style={{ ...styles.td, textAlign: 'center' }}>
        {count >= 5 ? '🏆 Power User' : count >= 3 ? '⭐ Active' : count >= 1 ? '✅ Updated' : '—'}
      </td>
    </tr>
  );
}

// ── ThankYouBanner component ──────────────────────────────────────────────────
function ThankYouBanner({ message, visible }) {
  if (!visible) return null;
  return (
    <div style={styles.banner}>
      <span style={{ fontSize: '1.4rem', marginRight: '10px' }}>🎉</span>
      {message}
    </div>
  );
}

// ── Main App component ────────────────────────────────────────────────────────
class App extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      counts: {},          // { "CUST-1001": 3, ... }
      totalUpdates: 0,
      sessionUpdates: 0,
      uniqueCustomers: 0,
      thankYouMessage: '',
      showBanner: false,
      loading: true,
      error: null,
      lastRefresh: null,
      highlightId: null,   // recently-updated customer for row highlight
    };
    this._bannerTimer = null;
  }

  componentDidMount() {
    this.loadStats();
    // Poll for live updates every 10 seconds
    this._pollInterval = setInterval(() => this.loadStats(true), 10000);
  }

  componentWillUnmount() {
    clearInterval(this._pollInterval);
    clearTimeout(this._bannerTimer);
  }

  async loadStats(silent = false) {
    if (!silent) this.setState({ loading: true, error: null, isAuthError: false });
    try {
      const data = await apiFetch('/api/tracker/stats');
      const prevCounts = this.state.counts;
      const newCounts = data.countsByCustomer || {};

      // Detect which customer was just updated (count increased)
      let highlightId = null;
      for (const [id, count] of Object.entries(newCounts)) {
        if ((prevCounts[id] || 0) < count) {
          highlightId = id;
          break;
        }
      }

      const wasUpdated = highlightId !== null;
      this.setState({
        counts: newCounts,
        totalUpdates: data.totalUpdates || 0,
        sessionUpdates: data.sessionUpdates || 0,
        uniqueCustomers: data.uniqueCustomersUpdated || 0,
        thankYouMessage: data.thankYouMessage || '',
        loading: false,
        lastRefresh: new Date().toLocaleTimeString(),
        highlightId,
        showBanner: wasUpdated ? true : this.state.showBanner,
        isAuthError: false,
      });

      if (wasUpdated) {
        clearTimeout(this._bannerTimer);
        this._bannerTimer = setTimeout(() => this.setState({ showBanner: false, highlightId: null }), 4000);
      }
    } catch (err) {
      const isAuth = err.status === 401 || (err.message && err.message.includes('401'));
      this.setState({
        loading: false,
        isAuthError: isAuth,
        error: isAuth
          ? 'Authentication required: You must be logged in to view customer update counts.'
          : 'Could not connect to EXP 4 server on port 3002. Make sure it is running.'
      });
    }
  }

  handleRefresh() {
    this.loadStats();
  }

  render() {
    const { counts, totalUpdates, sessionUpdates, uniqueCustomers, thankYouMessage,
            showBanner, loading, error, lastRefresh, highlightId } = this.state;

    const sortedEntries = Object.entries(counts).sort((a, b) => b[1] - a[1]);

    return (
      <div style={styles.page}>
        <div style={styles.card}>
          {/* Header */}
          <div style={styles.header}>
            <div>
              <h1 style={styles.title}>📚 Library Project</h1>
              <p style={styles.subtitle}>Experiment 4 — Customer Update Tracker</p>
            </div>
            <button style={styles.refreshBtn} onClick={() => this.handleRefresh()} disabled={loading}>
              {loading ? '⟳ Loading…' : '⟳ Refresh'}
            </button>
          </div>

          {/* Thank-you banner */}
          <ThankYouBanner message={thankYouMessage} visible={showBanner} />

          {/* Error / Auth Required state */}
          {error && (
            <div style={this.state.isAuthError ? styles.authBox : styles.errorBox}>
              {this.state.isAuthError ? (
                <div>
                  <div style={{ fontSize: '2rem', marginBottom: '8px' }}>🔒</div>
                  <div style={{ fontWeight: '700', fontSize: '1.05rem', color: '#facc15', marginBottom: '6px' }}>
                    Login Required
                  </div>
                  <p style={{ color: '#cbd5e1', fontSize: '0.85rem', marginBottom: '16px' }}>
                    Customer activity and individual update counts are available only to logged-in users.
                  </p>
                  <a href="/admin/login?redirect=/app" style={styles.loginBtn}>
                    🔑 Sign In to View Activity
                  </a>
                </div>
              ) : (
                error
              )}
            </div>
          )}

          {/* Stats summary */}
          {!error && (
            <div style={styles.statsRow}>
              <div style={styles.statCard}>
                <div style={styles.statNum}>{totalUpdates}</div>
                <div style={styles.statLabel}>Total Updates</div>
              </div>
              <div style={styles.statCard}>
                <div style={styles.statNum}>{sessionUpdates}</div>
                <div style={styles.statLabel}>This Session</div>
              </div>
              <div style={styles.statCard}>
                <div style={styles.statNum}>{uniqueCustomers}</div>
                <div style={styles.statLabel}>Customers Updated</div>
              </div>
            </div>
          )}

          {/* Per-customer table */}
          {!error && (
            <div style={styles.tableWrap}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>Customer ID</th>
                    <th style={{ ...styles.th, textAlign: 'center' }}>Update Count</th>
                    <th style={{ ...styles.th, textAlign: 'center' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedEntries.length === 0 ? (
                    <tr>
                      <td colSpan="3" style={{ ...styles.td, textAlign: 'center', color: '#64748b' }}>
                        No updates recorded yet. Update a customer in EXP 4 to see counts here.
                      </td>
                    </tr>
                  ) : (
                    sortedEntries.map(([id, count]) => (
                      <CustomerRow key={id} customerId={id} count={count} highlight={id === highlightId} />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Footer */}
          <div style={styles.footer}>
            {lastRefresh && <span>Last refreshed: {lastRefresh}</span>}
            <span>Counts persisted in <code>count.json</code> • Survive server restart</span>
          </div>
        </div>
      </div>
    );
  }
}

// ── Styles ────────────────────────────────────────────────────────────────────
const styles = {
  page: {
    minHeight: '100vh',
    background: 'linear-gradient(135deg, #0a0e19 0%, #0f172a 50%, #0a0e19 100%)',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: '40px 16px',
    fontFamily: "'Plus Jakarta Sans', 'Segoe UI', sans-serif",
    color: '#e2e8f0',
  },
  card: {
    background: 'rgba(15,23,42,0.95)',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: '16px',
    padding: '32px',
    width: '100%',
    maxWidth: '760px',
    boxShadow: '0 24px 64px rgba(0,0,0,0.5)',
  },
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: '24px',
    flexWrap: 'wrap',
    gap: '12px',
  },
  title: {
    margin: '0 0 4px',
    fontSize: '1.8rem',
    fontWeight: '800',
    color: '#facc15',
    letterSpacing: '-0.5px',
  },
  subtitle: {
    margin: 0,
    fontSize: '0.9rem',
    color: '#94a3b8',
  },
  refreshBtn: {
    padding: '10px 20px',
    background: 'rgba(234,179,8,0.15)',
    border: '1px solid rgba(234,179,8,0.4)',
    borderRadius: '8px',
    color: '#facc15',
    fontSize: '0.85rem',
    fontWeight: '600',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  banner: {
    display: 'flex',
    alignItems: 'center',
    padding: '14px 20px',
    background: 'linear-gradient(135deg, rgba(16,185,129,0.2), rgba(5,150,105,0.15))',
    border: '1px solid rgba(16,185,129,0.4)',
    borderRadius: '10px',
    color: '#6ee7b7',
    fontWeight: '600',
    fontSize: '0.95rem',
    marginBottom: '20px',
    animation: 'fadeIn 0.3s ease',
  },
  errorBox: {
    padding: '14px 20px',
    background: 'rgba(239,68,68,0.15)',
    border: '1px solid rgba(239,68,68,0.4)',
    borderRadius: '10px',
    color: '#fca5a5',
    marginBottom: '20px',
    fontSize: '0.9rem',
  },
  authBox: {
    padding: '24px 20px',
    background: 'rgba(234,179,8,0.08)',
    border: '1px solid rgba(234,179,8,0.3)',
    borderRadius: '12px',
    textAlign: 'center',
    marginBottom: '20px',
  },
  loginBtn: {
    display: 'inline-block',
    padding: '10px 24px',
    background: '#eab308',
    color: '#000',
    fontWeight: '700',
    borderRadius: '8px',
    textDecoration: 'none',
    fontSize: '0.9rem',
    cursor: 'pointer',
  },
  statsRow: {
    display: 'flex',
    gap: '16px',
    marginBottom: '24px',
    flexWrap: 'wrap',
  },
  statCard: {
    flex: '1',
    minWidth: '120px',
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: '12px',
    padding: '20px 16px',
    textAlign: 'center',
  },
  statNum: {
    fontSize: '2rem',
    fontWeight: '800',
    color: '#facc15',
    lineHeight: 1,
    marginBottom: '6px',
  },
  statLabel: {
    fontSize: '0.78rem',
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: '0.08em',
  },
  tableWrap: {
    overflowX: 'auto',
    borderRadius: '10px',
    border: '1px solid rgba(255,255,255,0.08)',
    marginBottom: '20px',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
  },
  th: {
    padding: '12px 16px',
    background: 'rgba(255,255,255,0.05)',
    color: '#94a3b8',
    fontSize: '0.78rem',
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: '0.07em',
    borderBottom: '1px solid rgba(255,255,255,0.08)',
    textAlign: 'left',
  },
  td: {
    padding: '12px 16px',
    color: '#cbd5e1',
    fontSize: '0.9rem',
    borderBottom: '1px solid rgba(255,255,255,0.05)',
  },
  footer: {
    display: 'flex',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '8px',
    fontSize: '0.75rem',
    color: '#475569',
  },
};

// ── Mount ─────────────────────────────────────────────────────────────────────
ReactDOM.render(<App />, document.getElementById('root'));

