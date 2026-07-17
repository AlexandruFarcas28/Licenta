/**
 * @fileoverview Root component of the SAM-APR application (React Native / Expo).
 * Manages the main tab navigation with 8 tabs (Robot, AI, Screening,
 * Dashboard, History, Reminders, SLAM, Manual), conditional routing to the
 * authentication screen, fetching of screening history and reminders,
 * and support for active screening drafts (badge + resume from history).
 * @author Farcas Alexandru
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  StatusBar, ActivityIndicator, ScrollView, Platform,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import { useAuth }          from './src/hooks/useAuth';
import { COLORS }           from './src/theme';
import { authFetch }        from './src/api';
import { decryptData }      from './src/utils';

import AuthScreen      from './src/screens/AuthScreen';
import RobotScreen     from './src/screens/RobotScreen';
import AIScreen        from './src/screens/AIScreen';
import ScreeningScreen from './src/screens/ScreeningScreen';
import DashboardScreen from './src/screens/DashboardScreen';
import HistoryScreen   from './src/screens/HistoryScreen';
import RemindersScreen from './src/screens/RemindersScreen';
import SLAMScreen      from './src/screens/SLAMScreen';
import ManualScreen from './src/screens/ManualScreen';

const TABS = [
  { key: 'robot',     emoji: '🎮',  title: 'Robot'      },
  { key: 'ai',        emoji: '🤖',  title: 'Sam AI'     },
  { key: 'screening', emoji: '🩺',  title: 'Screening'  },
  { key: 'dashboard', emoji: '📊',  title: 'Dashboard'  },
  { key: 'history',   emoji: '📋',  title: 'Istoric'    },
  { key: 'reminders', emoji: '🔔',  title: 'Mementouri' },
  { key: 'slam',      emoji: '🗺️', title: 'SLAM'       },
  { key: 'manual',    emoji: '📖', title: 'Manual'     },
];

/**
 * Internal application component that manages the main navigation logic
 * and global state. Displays a splash screen during session loading,
 * AuthScreen if the user is not authenticated, or the main tabs
 * if authenticated.
 *
 * @returns {React.ReactElement}
 */
function AppInner() {
  const { user, login, register, logout, loading } = useAuth();
  const [tab, setTab]                  = useState('robot');
  const [screeningHistory, setHistory] = useState([]);
  const [reminders, setReminders]      = useState([]);
  const [activeDraft, setActiveDraft]  = useState(null);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (user) {
      fetchHistory();
      fetchReminders();
    }
  }, [user]);

  /**
   * Fetches the user's screenings from the server and decrypts them.
   * Each entry receives a 'data' field with the decrypted result.
   * Decryption errors are logged but do not block the display of other entries.
   *
   * @returns {Promise<void>}
   */
  const fetchHistory = useCallback(async () => {
    if (!user) return;
    try {
      const res = await authFetch('/screenings');
      if (res.ok) {
        const raw = await res.json();
        setHistory(raw.map(item => {
          let data = null;
          try {
            data = decryptData(item.encrypted_data, user.username);
          } catch (e) {
            console.error('[fetchHistory] Nu s-a putut decripta entry-ul', item.id, e.message);
          }
          return { ...item, data };
        }));
      }
    } catch (e) {
      console.error('[fetchHistory] Eroare rețea:', e.message);
    }
  }, [user]);

  /**
   * Fetches the user's reminders from the server and normalizes
   * the repeatType and selectedDays fields (parses the selectedDays JSON string).
   *
   * @returns {Promise<void>}
   */
  const fetchReminders = useCallback(async () => {
    if (!user) return;
    try {
      const res = await authFetch('/reminders');
      if (res.ok) {
        const raw = await res.json();
        setReminders(raw.map(r => ({
          ...r,
          repeatType:   r.repeat_type || 'daily',
          selectedDays: (() => {
            try { return JSON.parse(r.selected_days || '[0,1,2,3,4,5,6]'); }
            catch { return [0,1,2,3,4,5,6]; }
          })(),
        })));
      }
    } catch (e) {
      console.error('[fetchReminders] Eroare rețea:', e.message);
    }
  }, [user]);

  /**
   * Sets the active draft and navigates to the Screening tab to continue
   * filling in a screening previously saved as a Draft. Displays an orange
   * badge on the Screening tab as long as an active draft exists.
   *
   * @param {Object} entry The history entry with the 'data' field (decrypted).
   * @returns {void}
   */
  const handleContinueDraft = useCallback((entry) => {
    setActiveDraft(entry);
    setTab('screening');
  }, []);

  if (loading) {
    return (
      <View style={s.splash}>
        <Text style={{ fontSize: 52, marginBottom: 18 }}>🧠</Text>
        <ActivityIndicator color={COLORS.accent} size="large" />
        <Text style={s.splashTxt}>Se încarcă...</Text>
      </View>
    );
  }
  if (!user) {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor="#0f172a" />
        <AuthScreen onLogin={login} onRegister={register} />
      </>
    );
  }

  const renderScreen = () => {
    switch (tab) {
      case 'robot':     return <RobotScreen />;
      case 'ai':        return <AIScreen />;
      case 'manual':    return <ManualScreen />;
      case 'screening':
        return (
          <ScreeningScreen
            user={user}
            onHistoryUpdate={fetchHistory}
            initialData={activeDraft?.data}
            draftId={activeDraft?.id}
            onDraftCleared={() => setActiveDraft(null)}
            onDraftSaved={(newId) =>
              setActiveDraft(prev => prev ? { ...prev, id: newId } : null)
            }
          />
        );
      case 'dashboard': return <DashboardScreen screeningHistory={screeningHistory} />;
      case 'history':
        return (
          <HistoryScreen
            screeningHistory={screeningHistory}
            user={user}
            onUpdate={fetchHistory}
            onContinueDraft={handleContinueDraft}
          />
        );
      case 'reminders': return <RemindersScreen reminders={reminders} user={user} onUpdate={fetchReminders} />;
      case 'slam':      return <SLAMScreen />;
      default:          return <RobotScreen />;
    }
  };

  return (
    <SafeAreaView style={s.root} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.mainBg} />

      <View style={s.header}>
        <Text style={s.headerTitle} numberOfLines={1}>
          🤖 SAM-APR — {user.username}
        </Text>
        <TouchableOpacity
          style={s.logoutBtn}
          onPress={logout}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={s.logoutTxt}>Logout</Text>
        </TouchableOpacity>
      </View>

      <View style={{ flex: 1 }}>
        {renderScreen()}
      </View>

      <View style={[s.tabBar, { paddingBottom: Math.max(insets.bottom, 6) }]}>
        <View style={s.tabBarCenterer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.tabBarInner}
          >
            {TABS.map(t => {
              const active        = tab === t.key;
              const hasDraftBadge = t.key === 'screening' && activeDraft !== null;
              return (
                <TouchableOpacity
                  key={t.key}
                  style={[s.tabItem, active && s.tabItemActive]}
                  onPress={() => setTab(t.key)}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                >
                  <View>
                    <Text style={s.tabEmoji}>{t.emoji}</Text>
                    {hasDraftBadge && <View style={s.draftDot} />}
                  </View>
                  <Text style={[s.tabLabel, active && s.tabLabelActive]}>
                    {t.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </SafeAreaView>
  );
}

/**
 * The exported root component. Wraps AppInner in SafeAreaProvider for
 * correct inset handling on all platforms.
 *
 * @returns {React.ReactElement}
 */
export default function App() {
  return (
    <SafeAreaProvider>
      <AppInner />
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.mainBg },

  splash:    { flex: 1, backgroundColor: '#0f172a', alignItems: 'center', justifyContent: 'center' },
  splashTxt: { color: COLORS.textMuted, marginTop: 14, fontSize: 16 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: COLORS.panelBg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerTitle: { color: COLORS.accent, fontWeight: '700', fontSize: 14, flex: 1 },
  logoutBtn:   { backgroundColor: COLORS.danger, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 9, marginLeft: 10 },
  logoutTxt:   { color: '#fff', fontWeight: '600', fontSize: 13 },

  tabBar:         { backgroundColor: COLORS.panelBg, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 4 },
  tabBarCenterer: {
    ...(Platform.OS === 'web' && { maxWidth: 800, width: '100%', alignSelf: 'center' }),
  },
  tabBarInner:    { flexDirection: 'row', paddingHorizontal: 4 },
  tabItem: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    minWidth: 76,
    minHeight: 56,
    marginHorizontal: 2,
    marginTop: 2,
    justifyContent: 'center',
  },
  tabItemActive:  { backgroundColor: COLORS.accent + '20' },
  tabEmoji:       { fontSize: 22, marginBottom: 2 },
  tabLabel:       { color: COLORS.textMuted, fontSize: 11, fontWeight: '500' },
  tabLabelActive: { color: COLORS.accent, fontWeight: '700' },
  draftDot: {
    position: 'absolute', top: -2, right: -4,
    width: 8, height: 8, borderRadius: 4,
    backgroundColor: '#d97706',
  },
});