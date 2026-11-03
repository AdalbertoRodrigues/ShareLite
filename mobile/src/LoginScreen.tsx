import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { LoginResult } from '../../client/src/shared/login';
import { looksLikeInvite } from '../../client/src/shared/invite';
import { join, LOGIN_ERRORS } from './session';
import { loadLogin } from './storage';
import { colors } from './theme';

type Joined = Extract<LoginResult, { ok: true }>;

interface Props {
  onJoined: (session: Joined) => void;
  /** Filled from a sharelite: link; joins right away when a name came with it. */
  link: { invite: string; name?: string } | null;
}

export function LoginScreen({ onJoined, link }: Props) {
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(true);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isInvite = looksLikeInvite(server);

  async function submit(override?: { server: string; username: string }) {
    setBusy(true);
    setError(null);
    const result = await join({
      server: override?.server ?? server,
      username: override?.username ?? username,
      key,
      remember,
    });
    setBusy(false);
    console.log(`[sharelite-login] ${result.ok ? 'ok' : result.error}`);
    if (result.ok) {
      onJoined(result);
      return;
    }
    let message = LOGIN_ERRORS[result.error] ?? result.error;
    if (result.error === 'rate_limited' && result.retryAfterSec)
      message += ` (${Math.ceil(result.retryAfterSec / 60)} min)`;
    setError(message);
  }

  useEffect(() => {
    void loadLogin().then((saved) => {
      if (!saved) return;
      setServer((s) => s || saved.serverUrl);
      setUsername((u) => u || saved.username);
      setRemember(saved.remember);
      setHasSavedKey(Boolean(saved.key));
    });
  }, []);

  useEffect(() => {
    if (!link) return;
    setServer(link.invite);
    if (link.name) {
      setUsername(link.name);
      void submit({ server: link.invite, username: link.name });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per link
  }, [link]);

  return (
    <KeyboardAvoidingView style={styles.root} behavior="height">
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>ShareLite</Text>
        <Text style={styles.subtitle}>Assista às telas compartilhadas pelos seus amigos.</Text>

        <Text style={styles.label}>Servidor ou código de convite</Text>
        <TextInput
          testID="server"
          style={[styles.input, isInvite && styles.inviteInput]}
          value={server}
          onChangeText={setServer}
          placeholder="share.seudominio.com ou sharelite:…"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          multiline={isInvite}
        />

        <Text style={styles.label}>Seu nome</Text>
        <TextInput
          testID="username"
          style={styles.input}
          value={username}
          onChangeText={setUsername}
          placeholder="Como os amigos vão te ver"
          placeholderTextColor={colors.muted}
          maxLength={24}
          autoCorrect={false}
        />

        {!isInvite && (
          <>
            <Text style={styles.label}>Chave de acesso</Text>
            <TextInput
              testID="key"
              style={styles.input}
              value={key}
              onChangeText={setKey}
              placeholder={hasSavedKey ? 'Salva neste aparelho' : 'Chave do servidor'}
              placeholderTextColor={colors.muted}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.row}>
              <Switch value={remember} onValueChange={setRemember} />
              <Text style={styles.muted}>Lembrar a chave neste aparelho</Text>
            </View>
          </>
        )}

        {error && <Text style={styles.error}>{error}</Text>}

        <Pressable
          testID="join"
          style={[styles.button, busy && styles.disabled]}
          disabled={busy}
          onPress={() => void submit()}
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Entrar</Text>
          )}
        </Pressable>
        <Text style={styles.note}>Este app só assiste: ele não usa o microfone nem a câmera.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  scroll: {
    padding: 24,
    paddingTop: 64,
    gap: 8,
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
  },
  title: { color: colors.text, fontSize: 32, fontWeight: '700' },
  subtitle: { color: colors.muted, marginBottom: 16 },
  label: { color: colors.muted, marginTop: 8 },
  input: {
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  inviteInput: { fontSize: 13, fontFamily: 'monospace', minHeight: 72 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  muted: { color: colors.muted },
  error: { color: colors.danger, marginTop: 8 },
  button: {
    backgroundColor: colors.accent,
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  disabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  note: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 16 },
});
