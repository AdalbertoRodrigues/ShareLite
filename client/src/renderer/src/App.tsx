import { useEffect, useState } from 'react';
import type { HostStatus } from '../../shared/host';
import { HostView } from './components/HostView';
import { LoginView, type Session } from './components/LoginView';
import { RoomView } from './components/RoomView';

type View = 'login' | 'host';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<View>('login');
  const [host, setHost] = useState<HostStatus | null>(null);
  const [defaultName, setDefaultName] = useState('');

  useEffect(() => {
    void window.sharelite.hostStatus().then(setHost);
    void window.sharelite.getSavedLogin().then((s) => setDefaultName(s.username));
    return window.sharelite.onHostStatus(setHost);
  }, []);

  const hosting = host?.state === 'running';

  if (session) {
    return (
      <RoomView
        session={session}
        invite={hosting ? host.invite : null}
        webLink={hosting && host.web && host.web.state !== 'starting' ? host.web.url : null}
        onLeave={(reason) => {
          setNotice(reason ?? null);
          setSession(null);
          // Back to the server screen while this PC is still hosting.
          setView(hosting ? 'host' : 'login');
        }}
      />
    );
  }

  if (view === 'host' && host) {
    return (
      <HostView
        status={host}
        defaultName={defaultName}
        onBack={() => setView('login')}
        onJoined={(s) => {
          setNotice(null);
          setSession(s);
        }}
      />
    );
  }

  return (
    <LoginView
      notice={notice}
      onHost={() => setView('host')}
      onLoggedIn={(s) => {
        setNotice(null);
        setSession(s);
      }}
    />
  );
}
