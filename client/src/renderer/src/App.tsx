import { useState } from 'react';
import { LoginView, type Session } from './components/LoginView';
import { RoomView } from './components/RoomView';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!session) {
    return (
      <LoginView
        notice={notice}
        onLoggedIn={(s) => {
          setNotice(null);
          setSession(s);
        }}
      />
    );
  }
  return (
    <RoomView
      session={session}
      onLeave={(reason) => {
        setNotice(reason ?? null);
        setSession(null);
      }}
    />
  );
}
