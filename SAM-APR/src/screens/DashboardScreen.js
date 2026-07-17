/**
 * @fileoverview Dashboard screen of the SAM-APR application. Displays visual
 * analytics based on the user's screening history: symptom selection to track
 * (persisted in AsyncStorage), horizontal chart of scores from the last 5 completed
 * screenings, per-symptom tracking with progress bars and trend indicators
 * (worsening/improving/stable), and statistics of the last complete screening.
 * @author Farcas Alexandru
 */

import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { COLORS, SYMPTOM_COLUMNS } from '../theme';

const DEFAULT_TRACKED = ['Sleep', 'Appetite', 'Concentration'];

/**
 * Returns the hex color corresponding to a numeric score (1-6).
 * Red for scores >= 4.5 (severe), orange >= 3.5 (moderate),
 * yellow >= 2.5 (mild), green for lower scores (normal).
 *
 * @param {number} s The average score (float, 1-6).
 * @returns {string} The hex color code.
 */
const scoreColor = (s) =>
  s >= 4.5 ? '#dc2626' : s >= 3.5 ? '#ea580c' : s >= 2.5 ? '#ca8a04' : '#16a34a';

/**
 * Returns the hex color corresponding to the severity state of a screening.
 *
 * @param {string} st The state ('Severe', 'Moderate', 'Mild', 'Draft', or other).
 * @returns {string} The hex color code.
 */
const stateColor = (st) => {
  if (st === 'Severe')   return '#dc2626';
  if (st === 'Moderate') return '#ea580c';
  if (st === 'Mild')     return '#ca8a04';
  if (st === 'Draft')    return '#6b7280';
  return '#16a34a';
};

/**
 * The main analytics screen. Loads tracked symptoms from AsyncStorage
 * on mount and saves them when they change. Displays symptom selection panels,
 * score evolution, per-symptom tracking and final statistics.
 *
 * @param {Object}   props
 * @param {Object[]} props.screeningHistory List of screenings (with decrypted 'data' field).
 * @param {Object}   [props.user]           The current user (for the storage key).
 * @returns {React.ReactElement}
 */
export default function DashboardScreen({ screeningHistory, user }) {
  const [tracked, setTracked] = useState(DEFAULT_TRACKED);
  const [loaded, setLoaded]   = useState(false);

  const userKey = user?.id ?? user?.username ?? user?.email ?? 'default';
  const storageKey = `dashboard:tracked:${userKey}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(storageKey);
        if (cancelled) return;
        if (saved) {
          const arr = JSON.parse(saved);
          if (Array.isArray(arr)) setTracked(arr);
          else setTracked(DEFAULT_TRACKED);
        } else {
          setTracked(DEFAULT_TRACKED);
        }
      } catch (e) {
        console.warn('Dashboard load tracked:', e);
        setTracked(DEFAULT_TRACKED);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [storageKey]);

  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(storageKey, JSON.stringify(tracked)).catch(() => {});
  }, [tracked, storageKey, loaded]);

  const completed = screeningHistory.filter(e => !e.data?.isDraft);
  const last5     = completed.slice(0, 5).reverse();

  const toggle = (sym) =>
    setTracked(prev => prev.includes(sym) ? prev.filter(s => s !== sym) : [...prev, sym]);

  const resetToDefault = () => setTracked(DEFAULT_TRACKED);
  const selectAll      = () => setTracked([...SYMPTOM_COLUMNS]);
  const clearAll       = () => setTracked([]);

  /**
   * Calculates the trend (worsening/improving/stable) for a given symptom
   * by comparing the last value with the second-to-last in the last 5 completed screenings.
   * A delta > 0.5 means worsening, < -0.5 means improving.
   *
   * @param {string} sym The symptom name (from SYMPTOM_COLUMNS).
   * @returns {'worsening'|'improving'|'stable'}
   */
  const trend = (sym) => {
    const vals = last5.map(e => e.data?.symptoms?.[sym] || 0);
    if (vals.length < 2) return 'stable';
    const last = vals[vals.length - 1], prev = vals[vals.length - 2];
    if (last > prev + 0.5) return 'worsening';
    if (last < prev - 0.5) return 'improving';
    return 'stable';
  };

  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 14 }}>
      <Text style={s.pageTitle}>📊 Dashboard & Analytics</Text>

     
      <View style={s.panel}>
        <View style={s.titleRow}>
          <Text style={s.panelTitle}>🎯 Simptome Urmărite</Text>
          <Text style={s.subTitle}>{tracked.length}/{SYMPTOM_COLUMNS.length}</Text>
        </View>

        <View style={s.chips}>
          {SYMPTOM_COLUMNS.map(sym => (
            <TouchableOpacity
              key={sym}
              style={[s.chip, tracked.includes(sym) && s.chipOn]}
              onPress={() => toggle(sym)}
            >
              <Text style={[s.chipTxt, tracked.includes(sym) && s.chipTxtOn]}>
                {tracked.includes(sym) ? '✅ ' : '⭕ '}{sym}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={s.actionsRow}>
          <TouchableOpacity style={s.actionBtn} onPress={selectAll}>
            <Text style={s.actionBtnTxt}>✅ Toate</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.actionBtn} onPress={clearAll}>
            <Text style={s.actionBtnTxt}>⭕ Niciuna</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.actionBtn} onPress={resetToDefault}>
            <Text style={s.actionBtnTxt}>🔄 Default</Text>
          </TouchableOpacity>
        </View>
      </View>

      {last5.length > 0 ? (
        <>
          <View style={s.panel}>
            <Text style={s.panelTitle}>📈 Evoluție Scor (Ultimele {last5.length})</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {last5.map((entry, i) => (
                  <View key={i} style={s.scoreCard}>
                    <Text style={s.scoreDate}>
                      {new Date(entry.data?.timestamp).toLocaleDateString('ro-RO', { day: '2-digit', month: 'short' })}
                    </Text>
                    <Text style={[s.scoreNum, { color: scoreColor(parseFloat(entry.data?.avgScore)) }]}>
                      {entry.data?.avgScore}
                    </Text>
                    <Text style={[s.scoreState, { color: stateColor(entry.state) }]}>
                      {entry.state}
                    </Text>
                  </View>
                ))}
              </View>
            </ScrollView>
          </View>

          <View style={s.panel}>
            <Text style={s.panelTitle}>🔍 Tracking Simptome</Text>
            {tracked.length === 0
              ? <Text style={s.muted}>Selectează simptome mai sus.</Text>
              : tracked.map(sym => {
                  const t   = trend(sym);
                  const val = last5.length > 0 ? last5[last5.length - 1].data?.symptoms?.[sym] || 0 : 0;
                  const tColor = t === 'worsening' ? '#dc2626' : t === 'improving' ? '#16a34a' : COLORS.textMuted;
                  const tIcon  = t === 'worsening' ? '📈 Agravare' : t === 'improving' ? '📉 Îmbunătățire' : '➡️ Stabil';
                  return (
                    <View key={sym} style={s.symRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.symName}>{sym}</Text>
                        <Text style={[s.symTrend, { color: tColor }]}>{tIcon}</Text>
                      </View>
                      <View style={s.bar}>
                        <View style={[s.barFill, { width: `${(val / 6) * 100}%`, backgroundColor: scoreColor(val) }]} />
                      </View>
                      <Text style={s.barVal}>{val}/6</Text>
                    </View>
                  );
                })
            }
          </View>

          {completed[0] && (
            <View style={s.panel}>
              <Text style={s.panelTitle}>🎯 Ultimul Screening</Text>
              <View style={s.statsRow}>
                {[
                  { lbl: 'Stare',       val: completed[0].state,           color: stateColor(completed[0].state) },
                  { lbl: 'Scor Mediu',  val: `${completed[0].data?.avgScore}/6`, color: scoreColor(parseFloat(completed[0].data?.avgScore)) },
                  { lbl: 'Completat',   val: `${completed[0].data?.completedCount}/${completed[0].data?.totalCount}`, color: COLORS.accent },
                ].map(({ lbl, val, color }) => (
                  <View key={lbl} style={s.statBox}>
                    <Text style={s.statLbl}>{lbl}</Text>
                    <Text style={[s.statVal, { color }]}>{val}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </>
      ) : (
        <View style={s.empty}>
          <Text style={{ fontSize: 48, marginBottom: 14 }}>📊</Text>
          <Text style={s.emptyTitle}>Niciun screening complet</Text>
          <Text style={s.emptySubtitle}>Completează primul screening din tab-ul 🩺 Screening</Text>
        </View>
      )}

      <View style={{ height: 30 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root:       { flex: 1, backgroundColor: COLORS.mainBg },
  pageTitle:  { color: COLORS.textMain, fontWeight: '700', fontSize: 20, marginBottom: 14 },
  panel:      { backgroundColor: COLORS.panelBg, borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: COLORS.border },
  panelTitle: { color: COLORS.textMain, fontWeight: '700', fontSize: 15, marginBottom: 12 },
  titleRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  subTitle:   { color: COLORS.textMuted, fontSize: 12, fontWeight: '600' },
  chips:      { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip:       { backgroundColor: COLORS.cardBg, borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7, borderWidth: 1, borderColor: COLORS.border },
  chipOn:     { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  chipTxt:    { color: COLORS.textMuted, fontSize: 12 },
  chipTxtOn:  { color: '#fff', fontWeight: '600' },

  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  actionBtn:  {
    flex: 1, backgroundColor: COLORS.inputBg,
    borderRadius: 8, paddingVertical: 8,
    borderWidth: 1, borderColor: COLORS.border,
    alignItems: 'center',
  },
  actionBtnTxt: { color: COLORS.textMain, fontSize: 12, fontWeight: '600' },

  scoreCard:  { backgroundColor: COLORS.inputBg, borderRadius: 10, padding: 14, alignItems: 'center', minWidth: 80 },
  scoreDate:  { color: COLORS.textMuted, fontSize: 11, marginBottom: 4 },
  scoreNum:   { fontSize: 26, fontWeight: '700', marginBottom: 2 },
  scoreState: { fontSize: 11, fontWeight: '600' },
  symRow:     { flexDirection: 'row', alignItems: 'center', marginBottom: 12, gap: 8 },
  symName:    { color: COLORS.textMain, fontSize: 13, fontWeight: '600' },
  symTrend:   { fontSize: 11, marginTop: 2 },
  bar:        { flex: 1, height: 10, backgroundColor: COLORS.inputBg, borderRadius: 5, overflow: 'hidden' },
  barFill:    { height: '100%', borderRadius: 5 },
  barVal:     { color: COLORS.textMain, fontSize: 12, fontWeight: '700', minWidth: 28, textAlign: 'right' },
  statsRow:   { flexDirection: 'row', gap: 10 },
  statBox:    { flex: 1, backgroundColor: COLORS.inputBg, borderRadius: 10, padding: 12, alignItems: 'center', borderWidth: 1, borderColor: COLORS.border },
  statLbl:    { color: COLORS.textMuted, fontSize: 11, marginBottom: 4 },
  statVal:    { fontWeight: '700', fontSize: 17 },
  riskAlert:  { backgroundColor: 'rgba(220,38,38,0.15)', borderRadius: 8, padding: 10, marginTop: 10, borderWidth: 1, borderColor: '#dc2626' },
  riskTxt:    { color: '#dc2626', fontWeight: '700', fontSize: 13 },
  empty:      { backgroundColor: COLORS.panelBg, borderRadius: 16, padding: 44, alignItems: 'center', marginBottom: 14 },
  emptyTitle: { color: COLORS.textMain, fontSize: 16, fontWeight: '700', marginBottom: 8 },
  emptySubtitle:{ color: COLORS.textMuted, textAlign: 'center', fontSize: 13 },
  muted:      { color: COLORS.textMuted, fontSize: 13, textAlign: 'center', padding: 16 },
});