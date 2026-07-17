/**
 * @fileoverview Robot Control screen of the SAM-APR application. Allows
 * manual (D-Pad) and autonomous control of the robot, toggling YOLO detection
 * on the video stream, monitoring the light level (with automatic YOLO
 * shutdown in darkness) and displaying SLAM state (blocks movement commands
 * during mapping). Persists preferences in AsyncStorage.
 * @author Farcas Alexandru
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View, Text, TouchableOpacity, Switch, ScrollView,
  StyleSheet, Animated, Platform, useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { COLORS, CONFIG } from '../theme';
import MJPEGView from '../components/Mjpegview';

const ROBOT_BASE = CONFIG.ROBOT_URL.match(/^(https?:\/\/[^/]+)/)[1];

const KEY_AUTO_YOLO_OFF = 'robot:autoYoloOff';
const KEY_AUTONOMOUS    = 'robot:isAutonomous';

/**
 * The main robot control screen. At width >= 900px (web) displays the control
 * panel on the left and camera on the right (side-by-side layout).
 * On mobile displays elements vertically.
 *
 * @returns {React.ReactElement}
 */
export default function RobotScreen() {
  const [isAutonomous,    setIsAutonomous]    = useState(true);
  const [responses,       setResponses]       = useState([]);
  const [autoYoloOff,     setAutoYoloOff]     = useState(true);
  const [yoloEnabled,     setYoloEnabled]     = useState(false);
  const [yoloLoading,     setYoloLoading]     = useState(false);
  const [yoloAvailable,   setYoloAvailable]   = useState(false);
  const [lightLevel,      setLightLevel]      = useState('luminos');
  const [slamActive,      setSlamActive]      = useState(false);

  const scrollRef     = useRef(null);
  const pulse         = useRef(new Animated.Value(1)).current;
  const slamPulse     = useRef(new Animated.Value(1)).current;
  const prevLightRef  = useRef('luminos');

  const { width: winWidth } = useWindowDimensions();
  const isWide = Platform.OS === 'web' && winWidth >= 900;

  useEffect(() => {
    (async () => {
      try {
        const a = await AsyncStorage.getItem(KEY_AUTO_YOLO_OFF);
        if (a !== null) setAutoYoloOff(a === 'true');
        const b = await AsyncStorage.getItem(KEY_AUTONOMOUS);
        if (b !== null) setIsAutonomous(b === 'true');
      } catch {}
    })();
  }, []);

  useEffect(() => {
    checkYoloStatus();
    checkLight();
    checkSlamStatus();
    const i1 = setInterval(checkLight, 5000);
    const i2 = setInterval(checkSlamStatus, 3000);
    return () => { clearInterval(i1); clearInterval(i2); };
  }, []);

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.15, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1,    duration: 900, useNativeDriver: true }),
      ])
    ).start();
    Animated.loop(
      Animated.sequence([
        Animated.timing(slamPulse, { toValue: 0.6, duration: 700, useNativeDriver: true }),
        Animated.timing(slamPulse, { toValue: 1,   duration: 700, useNativeDriver: true }),
      ])
    ).start();
  }, []);

  useEffect(() => {
    if (prevLightRef.current !== 'intunecos' && lightLevel === 'intunecos') {
      if (autoYoloOff && yoloEnabled && !yoloLoading && yoloAvailable && !slamActive) {
        addLog('🌙 YOLO oprit automat — întunecos');
        toggleYolo();
      }
    }
    prevLightRef.current = lightLevel;
  }, [lightLevel]); 

  /**
   * Adds an entry to the command log (maximum 40 lines).
   *
   * @param {string} msg The message to add to the log.
   * @returns {void}
   */
  const addLog = (msg) =>
    setResponses(prev => [...prev.slice(-40), msg]);

  /**
   * Queries the robot's /light endpoint and updates the light level
   * state ('luminos' or 'intunecos'). Called every 5 seconds.
   *
   * @returns {Promise<void>}
   */
  const checkLight = async () => {
    try {
      const res  = await fetch(`${ROBOT_BASE}/light`);
      if (!res.ok) return;
      const data = await res.json();
      setLightLevel(data.light);
    } catch {}
  };

  /**
   * Queries the robot's SLAM status and updates slamActive.
   * When slamActive=true, movement buttons are disabled.
   * Called every 3 seconds.
   *
   * @returns {Promise<void>}
   */
  const checkSlamStatus = async () => {
    try {
      const res = await fetch(`${ROBOT_BASE}/slam/status`);
      if (res.ok) {
        const data = await res.json();
        setSlamActive(!!data.data?.is_mapping);
      }
    } catch {}
  };

  /**
   * Queries the YOLO API for current state (available/active).
   * Updates yoloAvailable and yoloEnabled.
   *
   * @returns {Promise<void>}
   */
  const checkYoloStatus = async () => {
    try {
      const res = await fetch(`${CONFIG.YOLO_API}/status`);
      if (res.ok) {
        const data = await res.json();
        setYoloAvailable(data.yolo_available);
        setYoloEnabled(data.yolo_enabled);
      }
    } catch { setYoloAvailable(false); }
  };

  /**
   * Sends a movement or control command to the physical robot via ROBOT_URL.
   * Blocks the command if SLAM is active. Logs the response (or error)
   * in the command log. Special commands 'start'/'stop' update
   * the isAutonomous state.
   *
   * @param {string} cmd The command to send (e.g. 'sus', 'jos', 'stanga', 'dreapta',
   *   'start', 'stop', 'mode:autonom', 'mode:manual').
   * @returns {Promise<void>}
   */
  const sendCommand = async (cmd) => {
    if (slamActive) {
      addLog('🚫 SLAM activ — comandă ignorată');
      return;
    }
    addLog(`▶ ${cmd}`);
    if (cmd === 'start') setIsAutonomous(true);
    if (cmd === 'stop')  setIsAutonomous(false);
    try {
      const res  = await fetch(CONFIG.ROBOT_URL, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ command: cmd }),
      });
      const data = await res.json();
      if (res.status === 423) {
        addLog(`🚫 ${data.msg}`);
        checkSlamStatus();
        return;
      }
      addLog(`🤖 ${data.msg}`);
    } catch {
      addLog('❌ Eroare — robot offline?');
    }
  };

  /**
   * Handles switching between autonomous and manual mode. Persists the value
   * in AsyncStorage and sends the corresponding command to the robot.
   * Ignored if SLAM is active.
   *
   * @param {boolean} v The new switch value (true = autonomous).
   * @returns {void}
   */
  const handleAutonomousToggle = (v) => {
    if (slamActive) return;
    setIsAutonomous(v);
    AsyncStorage.setItem(KEY_AUTONOMOUS, String(v)).catch(() => {});
    sendCommand(v ? 'mode:autonom' : 'mode:manual');
  };

  /**
   * Handles toggling the automatic YOLO shutdown option in darkness.
   * Persists the value in AsyncStorage.
   *
   * @param {boolean} v The new value (true = automatically stops YOLO in darkness).
   * @returns {void}
   */
  const handleAutoYoloOffToggle = (v) => {
    setAutoYoloOff(v);
    AsyncStorage.setItem(KEY_AUTO_YOLO_OFF, String(v)).catch(() => {});
  };

  /**
   * Toggles YOLO state (ON/OFF) via the YOLO API. Blocks the action if
   * SLAM is active, YOLO is not available or a previous operation is in progress.
   * Logs the result in the log and updates yoloEnabled.
   *
   * @returns {Promise<void>}
   */
  const toggleYolo = async () => {
    if (slamActive) { addLog('🚫 SLAM activ'); return; }
    if (yoloLoading) return;
    if (!yoloAvailable) { addLog('❌ YOLO indisponibil'); return; }
    setYoloLoading(true);
    try {
      const res = await fetch(`${CONFIG.YOLO_API}/toggle_yolo`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ enable: !yoloEnabled }),
      });
      if (res.ok) {
        const data = await res.json();
        setYoloEnabled(data.yolo_enabled);
        addLog(`🤖 YOLO ${data.yolo_enabled ? 'ON ✅' : 'OFF ⭕'}`);
      }
    } catch { addLog('❌ Toggle YOLO eșuat'); }
    finally  { setYoloLoading(false); }
  };

  const cameraUri = useMemo(
    () => (yoloEnabled ? CONFIG.CAMERA_YOLO_URL : CONFIG.CAMERA_URL),
    [yoloEnabled]
  );

  const yoloBadge = yoloEnabled ? (
    <Animated.View style={[s.badge, { transform: [{ scale: pulse }] }]}>
      <View style={s.badgeDot} />
      <Text style={s.badgeTxt}>YOLO ACTIV</Text>
    </Animated.View>
  ) : null;

  const SlamBanner = slamActive ? (
    <Animated.View style={[s.slamBanner, { opacity: slamPulse }]}>
      <Text style={s.slamBannerIcon}>🚫</Text>
      <View style={{ flex: 1 }}>
        <Text style={s.slamBannerTitle}>SLAM activ</Text>
        <Text style={s.slamBannerText}>
          Controlul robotului e dezactivat. Oprește scanarea din tabul SLAM.
        </Text>
      </View>
    </Animated.View>
  ) : null;

  const blocked = slamActive;

  const ControlsBlock = (
    <View style={s.panel}>
      <View style={s.row}>
        <TouchableOpacity
          style={[s.btnGreen, blocked && s.btnDisabled]}
          onPress={() => sendCommand('start')}
          disabled={blocked}
        >
          <Text style={s.btnTxt}>▶ Pornire</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.btnRed, blocked && s.btnDisabled]}
          onPress={() => sendCommand('stop')}
          disabled={blocked}
        >
          <Text style={s.btnTxt}>■ Oprire</Text>
        </TouchableOpacity>
      </View>

      <View style={s.switchRow}>
        <Text style={[s.switchLbl, blocked && { opacity: 0.4 }]}>Mod Autonom</Text>
        <Switch
          value={isAutonomous}
          onValueChange={handleAutonomousToggle}
          disabled={blocked}
          trackColor={{ false: COLORS.border, true: COLORS.accent }}
          thumbColor="#fff"
        />
      </View>

      <View style={s.switchRow}>
        <View style={{ flex: 1, marginRight: 8 }}>
          <Text style={s.switchLbl}>🌙 Oprește YOLO pe întuneric</Text>
          <Text style={s.switchSub}>
            {lightLevel === 'intunecos' ? '🌑 Întunecos acum' : '☀️ Luminos acum'}
          </Text>
        </View>
        <Switch
          value={autoYoloOff}
          onValueChange={handleAutoYoloOffToggle}
          trackColor={{ false: COLORS.border, true: COLORS.accent }}
          thumbColor="#fff"
        />
      </View>

      <View style={[s.yoloRow, yoloEnabled && s.yoloRowOn, blocked && { opacity: 0.4 }]}>
        <TouchableOpacity
          onPress={toggleYolo}
          disabled={yoloLoading || !yoloAvailable || blocked}
          style={{ flex: 1, paddingVertical: 4, marginRight: 8 }}
          activeOpacity={0.7}
        >
          <Text style={[s.switchLbl, yoloEnabled && { color: COLORS.accent, fontWeight: '700' }]}>
            {yoloLoading    ? '⏳ Se schimbă...' :
             !yoloAvailable ? '📹 YOLO Indisponibil' :
             yoloEnabled    ? '🤖 Detecție Obiecte ON' : '📹 Cameră Normală'}
          </Text>
        </TouchableOpacity>
        <Switch
          value={yoloEnabled}
          onValueChange={toggleYolo}
          disabled={yoloLoading || !yoloAvailable || blocked}
          trackColor={{ false: COLORS.border, true: COLORS.accent }}
          thumbColor="#fff"
        />
      </View>
    </View>
  );

  const DpadBlock = (!isAutonomous && !blocked) ? (
    <View style={s.panel}>
      <Text style={s.panelTitle}>🕹️ Control Manual</Text>
      <View style={s.dpadRow}>
        <TouchableOpacity style={s.dpadBtn} onPress={() => sendCommand('sus')}>
          <Text style={s.dpadArrow}>⬆️</Text>
        </TouchableOpacity>
      </View>
      <View style={[s.dpadRow, { justifyContent: 'center', gap: 28 }]}>
        <TouchableOpacity style={s.dpadBtn} onPress={() => sendCommand('stanga')}>
          <Text style={s.dpadArrow}>⬅️</Text>
        </TouchableOpacity>
        <View style={{ width: 62 }} />
        <TouchableOpacity style={s.dpadBtn} onPress={() => sendCommand('dreapta')}>
          <Text style={s.dpadArrow}>➡️</Text>
        </TouchableOpacity>
      </View>
      <View style={s.dpadRow}>
        <TouchableOpacity style={s.dpadBtn} onPress={() => sendCommand('jos')}>
          <Text style={s.dpadArrow}>⬇️</Text>
        </TouchableOpacity>
      </View>
    </View>
  ) : null;

  const LogBlock = (
    <View style={s.panel}>
      <Text style={s.panelTitle}>📋 Log comenzi</Text>
      <ScrollView
        ref={scrollRef}
        style={{ maxHeight: 160 }}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd()}
      >
        {responses.length === 0
          ? <Text style={s.muted}>Nicio comandă trimisă...</Text>
          : responses.map((r, i) => <Text key={i} style={s.logLine}>{r}</Text>)
        }
      </ScrollView>
    </View>
  );

  const CameraBlock = (
    <View style={[s.panel, isWide && s.cameraPanelWide]}>
      <Text style={s.panelTitle}>
        📷 Camera {yoloEnabled ? '(YOLO)' : '(Normal)'}
      </Text>
      <MJPEGView
        uri={cameraUri}
        borderColor={yoloEnabled ? COLORS.accent : '#20304f'}
        borderWidth={yoloEnabled ? 3 : 2}
        background="#10192e"
        maxWidth={isWide ? 9999 : 600}
        overlay={yoloBadge}
      />
    </View>
  );

  return (
    <ScrollView style={s.root} contentContainerStyle={s.scrollContent}>
      <View style={[s.outer, Platform.OS === 'web' && s.outerWeb]}>
        {SlamBanner}
        <View style={[s.cols, isWide && s.colsWide]}>
          <View style={isWide ? s.colLeft : s.colFull}>
            {ControlsBlock}
            {DpadBlock}
            {isWide && LogBlock}
          </View>
          <View style={isWide ? s.colRight : s.colFull}>
            {CameraBlock}
          </View>
        </View>
        {!isWide && LogBlock}
        <View style={{ height: 24 }} />
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root:          { flex: 1, backgroundColor: COLORS.mainBg },
  scrollContent: { padding: 14 },
  outer:    {},
  outerWeb: { maxWidth: 1200, width: '100%', alignSelf: 'center' },
  cols:     { flexDirection: 'column' },
  colsWide: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  colFull:  { width: '100%' },
  colLeft:  { flex: 1, minWidth: 0 },
  colRight: {
    flex: 1.15, minWidth: 0,
    ...(Platform.OS === 'web' && {
      position: 'sticky', top: 14, alignSelf: 'flex-start',
    }),
  },
  slamBanner: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(220, 38, 38, 0.18)',
    borderColor: '#dc2626', borderWidth: 2,
    borderRadius: 14, padding: 14, marginBottom: 14, gap: 12,
  },
  slamBannerIcon:  { fontSize: 32 },
  slamBannerTitle: { color: '#dc2626', fontWeight: '800', fontSize: 16, marginBottom: 3 },
  slamBannerText:  { color: '#fca5a5', fontSize: 13, lineHeight: 18 },
  panel: {
    backgroundColor: COLORS.panelBg,
    borderRadius: 16, padding: 16, marginBottom: 14,
    borderWidth: 1, borderColor: COLORS.border,
  },
  cameraPanelWide: { marginBottom: 0 },
  panelTitle: { color: COLORS.textMain, fontWeight: '700', fontSize: 15, marginBottom: 12 },
  row:       { flexDirection: 'row', gap: 12, marginBottom: 14 },
  btnGreen:  { flex: 1, backgroundColor: '#1a7a3a', borderRadius: 10, padding: 13, alignItems: 'center' },
  btnRed:    { flex: 1, backgroundColor: COLORS.danger, borderRadius: 10, padding: 13, alignItems: 'center' },
  btnDisabled: { opacity: 0.35 },
  btnTxt:    { color: '#fff', fontWeight: '700', fontSize: 15 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  switchLbl: { color: COLORS.textMuted, fontSize: 14 },
  switchSub: { color: COLORS.textMuted, fontSize: 11, marginTop: 2, opacity: 0.7 },
  yoloRow:   {
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 9, padding: 10,
    borderWidth: 1.5, borderColor: COLORS.border, marginTop: 4,
  },
  yoloRowOn: { borderColor: COLORS.accent, backgroundColor: 'rgba(36,118,255,0.1)' },
  dpadRow:   { flexDirection: 'row', justifyContent: 'center', marginBottom: 8 },
  dpadBtn:   {
    width: 64, height: 64,
    backgroundColor: COLORS.accent2,
    borderRadius: 32,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: COLORS.border,
  },
  dpadArrow: { fontSize: 26 },
  badge:     {
    position: 'absolute', top: 10, right: 10,
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(36,118,255,0.92)',
    borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6, gap: 6,
  },
  badgeDot:  { width: 8, height: 8, backgroundColor: '#00ff00', borderRadius: 4 },
  badgeTxt:  { color: '#fff', fontWeight: '700', fontSize: 12 },
  logLine:   { color: COLORS.textMain, fontSize: 13, marginBottom: 3 },
  muted:     { color: COLORS.textMuted, fontSize: 13 },
});