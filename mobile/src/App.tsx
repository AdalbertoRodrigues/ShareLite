import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import type { LoginResult } from '../../client/src/shared/login';
import { parseInviteLink } from './links';
import { LoginScreen } from './LoginScreen';
import { RoomScreen } from './RoomScreen';
import { restorePins } from './session';
import { colors } from './theme';

type Joined = Extract<LoginResult, { ok: true }>;

export default function App() {
  const [session, setSession] = useState<Joined | null>(null);
  const [link, setLink] = useState<{ invite: string; name?: string } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void restorePins().finally(() => setReady(true));
    // Invite links ("sharelite:…") opened from other apps.
    void Linking.getInitialURL().then((url) => url && setLink(parseInviteLink(url)));
    const sub = Linking.addEventListener('url', ({ url }) => {
      setSession(null);
      setLink(parseInviteLink(url));
    });
    return () => sub.remove();
  }, []);

  const leave = useCallback(() => setSession(null), []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style="light" />
      {ready &&
        (session ? (
          <RoomScreen
            livekitUrl={session.livekitUrl}
            token={session.token}
            identity={session.identity}
            onLeave={leave}
          />
        ) : (
          <LoginScreen onJoined={setSession} link={link} />
        ))}
    </View>
  );
}
