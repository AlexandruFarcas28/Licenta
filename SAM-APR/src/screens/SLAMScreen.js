/**
 * @fileoverview SLAM (Simultaneous Localization And Mapping) control screen
 * of the SAM-APR application. Allows starting/stopping 3D scanning, viewing
 * the status (points, steps, progress), previewing the generated map (top/3D,
 * area/contour) and exporting the map as a .PLY file. The preview updates
 * automatically every 3 seconds during mapping.
 * @author Farcas Alexandru
 */

import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet,
  Image, Linking,
} from 'react-native';
import { COLORS, CONFIG } from '../theme';
import { alertDialog } from '../utils-ui';

const SLAM_BASE = CONFIG.SLAM_URL;

/**
 * The SLAM screen. Queries SLAM status every 2 seconds and displays
 * panels for scan control, map preview and PLY export.
 *
 * @returns {React.ReactElement}
 */
export default function SLAMScreen() {
  const [status, setStatus]   = useState({ is_mapping: false, point_count: 0, progress: 0, state: 'IDLE' });
  const [previewKey, setPrev] = useState(0);
  const [view, setView]       = useState('top');
  const [mode, setMode]       = useState('area');

  useEffect(() => {
    const i = setInterval(refresh, 2000);
    refresh();
    return () => clearInterval(i);
  }, []);

  useEffect(() => {
    if (!status.is_mapping) return;
    const i = setInterval(() => setPrev(k => k + 1), 3000);
    return () => clearInterval(i);
  }, [status.is_mapping]);

  /**
   * Fetches the current status of the SLAM process from the server and updates
   * the local state (is_mapping, point_count, progress, state, step_count etc.).
   *
   * @returns {Promise<void>}
   */
  const refresh = async () => {
    try {
      const r = await fetch(`${SLAM_BASE}/status`);
      if (r.ok) {
        const d = await r.json();
        setStatus(d.data || d);
      }
    } catch {}
  };

  /**
   * Sends the SLAM scan start command to the server (POST /start).
   * Displays an error dialog if the server responds with non-OK.
   *
   * @returns {Promise<void>}
   */
  const start = async () => {
    try {
      const r = await fetch(`${SLAM_BASE}/start`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({}),
      });
      const d = await r.json();
      if (!r.ok) alertDialog('Eroare', d.msg || 'Pornire eșuată');
    } catch (e) { alertDialog('Eroare rețea', e.message); }
  };

  /**
   * Sends the SLAM scan stop command to the server (POST /stop).
   * After 1.5 seconds forces a refresh of the map preview.
   *
   * @returns {Promise<void>}
   */
  const stop = async () => {
    try {
      await fetch(`${SLAM_BASE}/stop`, { method: 'POST' });
      setTimeout(() => setPrev(k => k + 1), 1500);
    } catch (e) { alertDialog('Eroare', e.message); }
  };

  /**
   * Opens the .PLY file download URL in the browser/system.
   * The URL includes the selected mode (area/contour) and a timestamp to
   * avoid caching.
   *
   * @returns {void}
   */
  const downloadPLY = () => {
    const url = `${SLAM_BASE}/download.ply?mode=${mode}&t=${Date.now()}`;
    Linking.openURL(url).catch(e => alertDialog('Descărcare eșuată', e.message));
  };

  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 14 }}>

      <View style={s.panel}>
        <Text style={s.panelTitle}>🌐 SLAM — Aria + Contur</Text>
        <Text style={s.muted}>
          Robotul explorează aria scanând cu cei 3 sonari. Conturul se extrage
          prin sectoare radiale. Selectează ce vrei să descarci.
        </Text>

        <View style={s.btnRow}>
          {!status.is_mapping ? (
            <TouchableOpacity style={s.btnGreen} onPress={start}>
              <Text style={s.btnTxt}>▶ Start scanare</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={s.btnRed} onPress={stop}>
              <Text style={s.btnTxt}>■ Oprește</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={s.statRow}>
          <View style={s.statBox}>
            <Text style={s.statLbl}>Puncte</Text>
            <Text style={s.statVal}>{(status.point_count || 0).toLocaleString()}</Text>
          </View>
          <View style={s.statBox}>
            <Text style={s.statLbl}>Pași</Text>
            <Text style={s.statVal}>{status.step_count || 0}/{status.max_steps || '—'}</Text>
          </View>
          <View style={s.statBox}>
            <Text style={s.statLbl}>Stare</Text>
            <Text style={s.statVal}>{status.state || 'IDLE'}</Text>
          </View>
        </View>

        {status.is_mapping && (
          <View style={{ marginTop: 12 }}>
            <View style={s.progressBg}>
              <View style={[s.progressFill, { width: `${status.progress || 0}%` }]} />
            </View>
            <Text style={s.progressTxt}>{status.progress || 0}%</Text>
          </View>
        )}
      </View>

      <View style={s.panel}>
        <Text style={s.panelTitle}>👁 Preview</Text>

        <View style={s.modeRow}>
          <TouchableOpacity
            style={[s.modeBtn, mode === 'area' && s.modeBtnActive]}
            onPress={() => { setMode('area'); setPrev(k => k + 1); }}
          >
            <Text style={[s.modeBtnTxt, mode === 'area' && s.modeBtnTxtActive]}>
              📍 Aria
            </Text>
            <Text style={s.modeBtnSub}>tot ce a mapat</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.modeBtn, mode === 'contour' && s.modeBtnActive]}
            onPress={() => { setMode('contour'); setPrev(k => k + 1); }}
          >
            <Text style={[s.modeBtnTxt, mode === 'contour' && s.modeBtnTxtActive]}>
              ⬡ Contur
            </Text>
            <Text style={s.modeBtnSub}>doar perimetrul</Text>
          </TouchableOpacity>
        </View>

        <View style={s.viewRow}>
          <TouchableOpacity
            style={[s.viewToggle, view === 'top' && s.viewToggleActive]}
            onPress={() => { setView('top'); setPrev(k => k + 1); }}
          >
            <Text style={s.viewToggleTxt}>Top</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.viewToggle, view === 'perspective' && s.viewToggleActive]}
            onPress={() => { setView('perspective'); setPrev(k => k + 1); }}
          >
            <Text style={s.viewToggleTxt}>3D</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.smallBtn} onPress={() => setPrev(k => k + 1)}>
            <Text style={s.smallBtnTxt}>🔄</Text>
          </TouchableOpacity>
        </View>

        <Image
          source={{ uri: `${SLAM_BASE}/preview?view=${view}&mode=${mode}&t=${previewKey}` }}
          style={s.mapImg}
          resizeMode="contain"
        />
      </View>

      <View style={s.panel}>
        <Text style={s.panelTitle}>📥 Export</Text>
        <Text style={s.muted}>
          Descarcă <Text style={{ fontWeight: '700', color: COLORS.accent }}>
            {mode === 'area' ? 'aria completă' : 'doar conturul'}
          </Text> ca fișier .PLY.
        </Text>
        <TouchableOpacity style={s.btnDownload} onPress={downloadPLY}>
          <Text style={s.btnTxt}>
            📥 Descarcă {mode === 'area' ? 'aria' : 'conturul'} (.PLY)
          </Text>
        </TouchableOpacity>
      </View>

      <View style={{ height: 30 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.mainBg },

  panel: {
    backgroundColor: COLORS.panelBg, borderRadius: 14,
    padding: 16, marginBottom: 14,
    borderWidth: 1, borderColor: COLORS.border,
  },
  panelTitle: { color: COLORS.textMain, fontWeight: '700', fontSize: 16, marginBottom: 10 },
  muted:      { color: COLORS.textMuted, fontSize: 13, lineHeight: 20 },

  btnRow:     { flexDirection: 'row', gap: 10, marginTop: 12 },
  btnGreen:   { flex: 1, backgroundColor: '#16a34a', borderRadius: 10, padding: 13, alignItems: 'center' },
  btnRed:     { flex: 1, backgroundColor: COLORS.danger, borderRadius: 10, padding: 13, alignItems: 'center' },
  btnDownload:{ backgroundColor: COLORS.accent, borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 12 },
  btnTxt:     { color: '#fff', fontWeight: '700', fontSize: 14 },

  progressTxt: { color: COLORS.textMuted, fontSize: 12, marginTop: 4, textAlign: 'right' },
  progressBg:  { backgroundColor: COLORS.inputBg, height: 8, borderRadius: 4, overflow: 'hidden' },
  progressFill:{ backgroundColor: COLORS.accent, height: '100%' },

  statRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  statBox: { flex: 1, backgroundColor: COLORS.inputBg, borderRadius: 8, padding: 10, alignItems: 'center' },
  statLbl: { color: COLORS.textMuted, fontSize: 11 },
  statVal: { color: COLORS.textMain, fontWeight: '700', fontSize: 15, marginTop: 2 },

  modeRow:        { flexDirection: 'row', gap: 10, marginBottom: 10 },
  modeBtn:        {
    flex: 1, padding: 12, borderRadius: 10,
    borderWidth: 2, borderColor: COLORS.border, alignItems: 'center',
    backgroundColor: COLORS.inputBg,
  },
  modeBtnActive:  { borderColor: COLORS.accent, backgroundColor: 'rgba(36,118,255,0.1)' },
  modeBtnTxt:     { color: COLORS.textMuted, fontWeight: '700', fontSize: 14 },
  modeBtnTxtActive: { color: COLORS.accent },
  modeBtnSub:     { color: COLORS.textMuted, fontSize: 10, marginTop: 2 },

  viewRow:    { flexDirection: 'row', justifyContent: 'flex-end', gap: 6, marginBottom: 10 },
  viewToggle: {
    paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8,
    borderWidth: 1, borderColor: COLORS.border,
  },
  viewToggleActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  viewToggleTxt:    { color: COLORS.textMain, fontWeight: '600', fontSize: 12 },
  smallBtn:    { backgroundColor: COLORS.accent, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  smallBtnTxt: { color: '#fff', fontWeight: '700' },

  mapImg: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: '#0a1020',
    borderRadius: 10,
    alignSelf: 'center',
    maxWidth: 800,
  },
});