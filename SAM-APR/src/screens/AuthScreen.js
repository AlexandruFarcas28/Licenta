/**
 * @fileoverview Authentication screen of the SAM-APR application. Displays a
 * unified login and registration form with local validation. Allows
 * switching between Login and Register modes via tabs. Displays server errors
 * or success confirmation in a colored box.
 * @author Farcas Alexandru
 */

import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
  StyleSheet, ScrollView, ActivityIndicator,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { COLORS } from '../theme';

/**
 * The authentication screen. Displays the Login/Register tabs, the input fields
 * corresponding to the active mode, local validation (empty passwords, mismatched
 * passwords, minimum length) and calls the parent callbacks on submit.
 *
 * @param {Object}   props
 * @param {Function} props.onLogin    Login callback: (username, password) => Promise<{success, error?}>.
 * @param {Function} props.onRegister Register callback: (username, email, password) => Promise<{success, error?, autoLoggedIn?}>.
 * @returns {React.ReactElement}
 */
export default function AuthScreen({ onLogin, onRegister }) {
  const [isLogin, setIsLogin]     = useState(true);
  const [username, setUsername]   = useState('');
  const [email, setEmail]         = useState('');
  const [password, setPassword]   = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [error, setError]         = useState('');
  const [loading, setLoading]     = useState(false);

  /**
   * Handles form submission. Validates fields, calls
   * onLogin or onRegister depending on the active mode and sets the
   * error or success message. Sets loading to true during the request.
   *
   * @returns {Promise<void>}
   */
  const handleSubmit = async () => {
    setError('');
    if (!username.trim() || !password.trim()) {
      setError('Completează username și parola.');
      return;
    }
    setLoading(true);

    if (isLogin) {
      const result = await onLogin(username.trim(), password);
      if (!result.success) setError(result.error);
    } else {
      if (password !== confirmPw) {
        setError('Parolele nu coincid.');
        setLoading(false);
        return;
      }
      if (password.length < 6) {
        setError('Parola trebuie să aibă minim 6 caractere.');
        setLoading(false);
        return;
      }
      const result = await onRegister(username.trim(), email.trim(), password);
      if (result.success) {
        setIsLogin(true);
        setPassword(''); setConfirmPw(''); setEmail('');
        setError('✅ Cont creat! Acum te poți loga.');
      } else {
        setError(result.error);
      }
    }
    setLoading(false);
  };

  return (
    <KeyboardAvoidingView
      style={s.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <View style={s.card}>

          
          <View style={s.logoCircle}>
            <Text style={s.logoEmoji}>🧠</Text>
          </View>
          <Text style={s.title}>Depression Navigator</Text>
          <Text style={s.subtitle}>SAM Robot & Mental Health</Text>

          
          <View style={s.tabRow}>
            <TouchableOpacity
              style={[s.tabBtn, isLogin && s.tabActive]}
              onPress={() => { setIsLogin(true); setError(''); }}
            >
              <Text style={[s.tabBtnText, isLogin && s.tabBtnTextActive]}>Login</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.tabBtn, !isLogin && s.tabActive]}
              onPress={() => { setIsLogin(false); setError(''); }}
            >
              <Text style={[s.tabBtnText, !isLogin && s.tabBtnTextActive]}>Register</Text>
            </TouchableOpacity>
          </View>

          
          <Text style={s.label}>Username</Text>
          <TextInput
            style={s.input}
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="username"
            placeholderTextColor={COLORS.textMuted}
            returnKeyType="next"
          />

          {!isLogin && (
            <>
              <Text style={s.label}>Email</Text>
              <TextInput
                style={s.input}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                placeholder="email@exemplu.com"
                placeholderTextColor={COLORS.textMuted}
                returnKeyType="next"
              />
            </>
          )}

          <Text style={s.label}>Parolă</Text>
          <TextInput
            style={s.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="••••••••"
            placeholderTextColor={COLORS.textMuted}
            returnKeyType={isLogin ? 'done' : 'next'}
            onSubmitEditing={isLogin ? handleSubmit : undefined}
          />

          {!isLogin && (
            <>
              <Text style={s.label}>Confirmă Parola</Text>
              <TextInput
                style={s.input}
                value={confirmPw}
                onChangeText={setConfirmPw}
                secureTextEntry
                placeholder="••••••••"
                placeholderTextColor={COLORS.textMuted}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
            </>
          )}

          
          {!!error && (
            <View style={[
              s.errorBox,
              error.startsWith('✅') && { borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,0.1)' }
            ]}>
              <Text style={[s.errorText, error.startsWith('✅') && { color: '#86efac' }]}>
                {error}
              </Text>
            </View>
          )}

          
          <TouchableOpacity
            style={[s.submitBtn, loading && { opacity: 0.5 }]}
            onPress={handleSubmit}
            disabled={loading}
          >
            {loading
              ? <ActivityIndicator color="#fff" />
              : <Text style={s.submitBtnText}>
                  {isLogin ? '🔐 Login' : '📝 Înregistrare'}
                </Text>
            }
          </TouchableOpacity>

          
          <Text style={s.hint}>
            ⚠️ Eroare de conexiune? Verifică IP-ul serverului în{'\n'}
            <Text style={{ color: COLORS.accent }}>src/theme.js → CONFIG.API_URL</Text>
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  root:           { flex: 1, backgroundColor: '#0f172a' },
  scroll:         { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  card:           {
    backgroundColor: '#1e293b',
    borderRadius: 18,
    padding: 28,
    width: '100%',
    maxWidth: 400,
    borderWidth: 1,
    borderColor: 'rgba(168,85,247,0.3)',
  },
  logoCircle:     {
    width: 68, height: 68,
    backgroundColor: '#7c3aed',
    borderRadius: 34,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  logoEmoji:      { fontSize: 32 },
  title:          { color: '#fff', fontSize: 22, fontWeight: '700', textAlign: 'center', marginBottom: 4 },
  subtitle:       { color: '#94a3b8', textAlign: 'center', marginBottom: 24, fontSize: 13 },
  tabRow:         { flexDirection: 'row', gap: 8, marginBottom: 22 },
  tabBtn:         {
    flex: 1, paddingVertical: 11,
    borderRadius: 9,
    backgroundColor: '#334155',
    alignItems: 'center',
  },
  tabActive:      { backgroundColor: '#7c3aed' },
  tabBtnText:     { color: '#94a3b8', fontWeight: '600', fontSize: 15 },
  tabBtnTextActive:{ color: '#fff' },
  label:          { color: '#cbd5e1', marginBottom: 6, marginTop: 6, fontSize: 14 },
  input:          {
    backgroundColor: '#334155',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#475569',
    color: '#fff',
    padding: 13,
    marginBottom: 2,
    fontSize: 15,
  },
  errorBox:       {
    backgroundColor: 'rgba(239,68,68,0.15)',
    borderWidth: 1,
    borderColor: '#ef4444',
    borderRadius: 9,
    padding: 12,
    marginVertical: 10,
  },
  errorText:      { color: '#fca5a5', fontSize: 13, lineHeight: 20 },
  submitBtn:      {
    backgroundColor: '#7c3aed',
    borderRadius: 10,
    padding: 15,
    alignItems: 'center',
    marginTop: 16,
  },
  submitBtnText:  { color: '#fff', fontWeight: '700', fontSize: 16 },
  hint:           {
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: 16,
    lineHeight: 18,
  },
});