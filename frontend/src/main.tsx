import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { Login } from './Login';
import { useAuth } from './useAuth';
import './styles.css';

function Root() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="auth-wrap">
        <div className="muted">Loading…</div>
      </div>
    );
  }

  return user ? <App user={user} /> : <Login />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
