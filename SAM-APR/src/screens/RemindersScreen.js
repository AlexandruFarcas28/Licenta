/**
 * @fileoverview Reminders management screen of the SAM-APR application.
 * Allows creating reminders with time, message and repeat type (daily,
 * Monday-Friday, weekend, custom per days). On save, schedules Expo local
 * notifications and sends data to the server. Allows enable/disable toggle
 * and deletion with confirmation. When the list changes, automatically
 * reschedules all notifications.
 * @author Farcas Alexandru
 */

import React, { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, Switch,
  ScrollView, StyleSheet,
} from 'react-native';
import { COLORS, DAYS_OF_WEEK } from '../theme';
import { authFetch } from '../api';
import { confirmDialog, alertDialog } from '../utils-ui';
import {
  setupNotificationChannel,
  requestPermissions,
  scheduleReminder,
  cancelReminder,
  rescheduleAllReminders,
} from '../notifications';

/**
 * The Reminders screen. Manages the add form, the existing list and
 * per-reminder actions (toggle enabled/disabled, deletion).
 *
 * @param {Object}   props
 * @param {Object[]} props.reminders The current list of reminders from the server.
 * @param {Object}   props.user      The currently authenticated user.
 * @param {Function} props.onUpdate  Callback for reloading reminders after a change.
 * @returns {React.ReactElement}
 */
export default function RemindersScreen({ reminders, user, onUpdate }) {
  const [isAdding, setIsAdding]         = useState(false);
  const [newHour, setNewHour]           = useState('');
  const [newMinute, setNewMinute]       = useState('');
  const [newMessage, setNewMessage]     = useState('');
  const [repeatType, setRepeatType]     = useState('daily');
  const [selectedDays, setSelectedDays] = useState([1,2,3,4,5]);
  const [hasPermission, setHasPermission] = useState(false);
  const [busy, setBusy]                 = useState(false);

  useEffect(() => {
    (async () => {
      try {
        await setupNotificationChannel();
        const granted = await requestPermissions();
        setHasPermission(granted);
      } catch (e) {
        console.error('[Reminders] init:', e);
      }
    })();
  }, []);

  useEffect(() => {
    if (!hasPermission) return;
    if (!Array.isArray(reminders)) return;
    rescheduleAllReminders(reminders);
  }, [reminders, hasPermission]);

  /**
   * Handles changes to the hour field in the add form.
   * Accepts only digits (0-9), maximum 2 characters, in the range 0-23.
   *
   * @param {string} t The current input value.
   * @returns {void}
   */
  const handleHourChange = (t) => {
    const cleaned = t.replace(/[^0-9]/g, '').slice(0, 2);
    if (cleaned === '') { setNewHour(''); return; }
    const n = parseInt(cleaned, 10);
    if (n >= 0 && n <= 23) setNewHour(cleaned);
  };
  /**
   * Handles changes to the minutes field in the add form.
   * Accepts only digits (0-9), maximum 2 characters, in the range 0-59.
   *
   * @param {string} t The current input value.
   * @returns {void}
   */
  const handleMinuteChange = (t) => {
    const cleaned = t.replace(/[^0-9]/g, '').slice(0, 2);
    if (cleaned === '') { setNewMinute(''); return; }
    const n = parseInt(cleaned, 10);
    if (n >= 0 && n <= 59) setNewMinute(cleaned);
  };
  /**
   * Builds the time string in HH:MM format from the current state of
   * the hour and minute fields, with zero-padding.
   *
   * @returns {string} The time in 'HH:MM' format.
   */
  const buildTimeString = () =>
    `${newHour.padStart(2, '0')}:${newMinute.padStart(2, '0')}`;

  /**
   * Returns the text label for a reminder's repeat type.
   * For predefined types (daily/weekdays/weekend) returns a fixed text,
   * for custom displays the selected days separated by commas.
   *
   * @param {Object} reminder The reminder object with repeatType and selectedDays fields.
   * @returns {string} The days label (e.g. 'Every day', 'Monday, Wednesday, Friday').
   */
  const getDayLabel = (reminder) => {
    if (reminder.repeatType === 'daily')    return 'În fiecare zi';
    if (reminder.repeatType === 'weekdays') return 'Luni-Vineri';
    if (reminder.repeatType === 'weekend')  return 'Sâmbătă-Duminică';
    let arr = reminder.selectedDays;
    if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch { arr = []; } }
    return (arr || []).sort().map(d => DAYS_OF_WEEK[d]).join(', ') || 'Nicio zi';
  };

  /**
   * Validates and saves a new reminder. Sends data to the server (POST
   * /reminders), then schedules local notifications. On success resets
   * the form and calls onUpdate. Sets busy to true during the request
   * to prevent double-press.
   *
   * @returns {Promise<void>}
   */
  const saveReminder = async () => {
    if (busy) return;
    if (newHour === '' || newMinute === '') {
      alertDialog('Ora incompletă', 'Te rog completează ora și minutele!');
      return;
    }
    if (!newMessage) {
      alertDialog('Mesaj lipsă', 'Te rog completează mesajul!');
      return;
    }
    if (repeatType !== 'daily' && selectedDays.length === 0) {
      alertDialog('Zi lipsă', 'Te rog selectează cel puțin o zi!');
      return;
    }

    const newTime    = buildTimeString();
    const daysToSave = repeatType === 'daily' ? [0,1,2,3,4,5,6] : selectedDays;

    setBusy(true);
    try {
      const res = await authFetch('/reminders', {
        method: 'POST',
        body: JSON.stringify({
          time:         newTime,
          message:      newMessage,
          enabled:      true,
          repeatType,
          selectedDays: JSON.stringify(daysToSave),
        }),
      });

      if (res.ok) {
        const created = await res.json().catch(() => null);
        if (created?.id) {
          await scheduleReminder({
            id:           created.id,
            time:         newTime,
            message:      newMessage,
            repeatType,
            selectedDays: JSON.stringify(daysToSave),
          });
        }
        setNewHour(''); setNewMinute(''); setNewMessage('');
        setRepeatType('daily'); setSelectedDays([1,2,3,4,5]);
        setIsAdding(false);
        if (onUpdate) await onUpdate();
      } else {
        const txt = await res.text().catch(() => '');
        alertDialog('Eroare salvare', `Server: ${res.status}\n${txt || ''}`);
      }
    } catch (e) {
      alertDialog('Eroare rețea', e.message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Toggles the enabled/disabled state of a reminder. Sends PATCH to the server,
   * then cancels or reschedules the corresponding local notifications.
   *
   * @param {number} id      The reminder ID.
   * @param {boolean} enabled The current state (true = active, false = inactive).
   * @returns {Promise<void>}
   */
  const toggleReminder = async (id, enabled) => {
    try {
      const res = await authFetch(`/reminders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !enabled }),
      });
      if (!res.ok) { alertDialog('Eroare', `Server: ${res.status}`); return; }
      if (enabled) await cancelReminder(id);
      else {
        const r = reminders.find(x => x.id === id);
        if (r) await scheduleReminder({ ...r, enabled: true });
      }
      if (onUpdate) await onUpdate();
    } catch (e) { alertDialog('Eroare rețea', e.message); }
  };

  /**
   * Deletes a reminder after confirmation. Cancels local notifications first,
   * then sends DELETE to the server and calls onUpdate.
   *
   * @param {number} id The ID of the reminder to delete.
   * @returns {void}
   */
  const deleteReminder = (id) => {
    confirmDialog(
      'Șterge Memento', 'Sigur vrei să ștergi acest memento?',
      async () => {
        try {
          await cancelReminder(id);
          const res = await authFetch(`/reminders/${id}`, { method: 'DELETE' });
          if (!res.ok) { alertDialog('Eroare ștergere', `Server: ${res.status}`); return; }
          if (onUpdate) await onUpdate();
        } catch (e) { alertDialog('Eroare rețea', e.message); }
      },
      'Șterge', 'Anulează', true
    );
  };

  /**
   * Adds or removes a day from the custom day selection. The result is
   * sorted in ascending order.
   *
   * @param {number} dayIndex The day index (0=Sunday, 1=Monday, ..., 6=Saturday).
   * @returns {void}
   */
  const toggleDaySelection = (dayIndex) => {
    setSelectedDays(prev =>
      prev.includes(dayIndex)
        ? prev.filter(d => d !== dayIndex)
        : [...prev, dayIndex].sort()
    );
  };

  const REPEAT_OPTIONS = [
    { value: 'daily',    label: '📅 Zilnic' },
    { value: 'weekdays', label: '💼 Luni-Vin' },
    { value: 'weekend',  label: '🎮 Weekend' },
    { value: 'custom',   label: '⚙️ Custom' },
  ];

  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 14 }}>
      <View style={s.headerRow}>
        <Text style={s.pageTitle}>🔔 Mementouri SAM</Text>
        <TouchableOpacity style={s.addBtn} onPress={() => setIsAdding(!isAdding)}>
          <Text style={s.addBtnText}>{isAdding ? '✕ Închide' : '+ Adaugă'}</Text>
        </TouchableOpacity>
      </View>

      {!hasPermission && (
        <View style={s.permWarning}>
          <Text style={s.permText}>⚠️ Notificările nu sunt activate.</Text>
          <TouchableOpacity
            onPress={async () => setHasPermission(await requestPermissions())}
            style={s.permBtn}
          >
            <Text style={s.permBtnText}>Activează</Text>
          </TouchableOpacity>
        </View>
      )}

      {isAdding && (
        <View style={s.panel}>
          <Text style={s.sectionTitle}>⏰ Ora</Text>
          <View style={s.timeRow}>
            <View style={s.timeBox}>
              <Text style={s.timeLabel}>Oră</Text>
              <TextInput
                style={s.timeInput}
                value={newHour}
                onChangeText={handleHourChange}
                placeholder="00"
                placeholderTextColor={COLORS.textMuted}
                keyboardType="number-pad"
                maxLength={2}
              />
            </View>
            <Text style={s.timeColon}>:</Text>
            <View style={s.timeBox}>
              <Text style={s.timeLabel}>Min</Text>
              <TextInput
                style={s.timeInput}
                value={newMinute}
                onChangeText={handleMinuteChange}
                placeholder="00"
                placeholderTextColor={COLORS.textMuted}
                keyboardType="number-pad"
                maxLength={2}
              />
            </View>
          </View>
          <Text style={s.timeHint}>
            Oră: 0-23 • Min: 0-59
            {newHour !== '' && newMinute !== '' && `  →  ${buildTimeString()}`}
          </Text>

          <Text style={s.sectionTitle}>💬 Mesaj</Text>
          <TextInput
            style={s.input}
            value={newMessage}
            onChangeText={setNewMessage}
            placeholder="ex: Ia medicamentele..."
            placeholderTextColor={COLORS.textMuted}
          />

          <Text style={s.sectionTitle}>🔄 Repetare</Text>
          <View style={s.repeatRow}>
            {REPEAT_OPTIONS.map(opt => (
              <TouchableOpacity
                key={opt.value}
                style={[s.repeatBtn, repeatType === opt.value && s.repeatBtnActive]}
                onPress={() => {
                  setRepeatType(opt.value);
                  if (opt.value === 'daily')    setSelectedDays([0,1,2,3,4,5,6]);
                  if (opt.value === 'weekdays') setSelectedDays([1,2,3,4,5]);
                  if (opt.value === 'weekend')  setSelectedDays([0,6]);
                  if (opt.value === 'custom')   setSelectedDays([]);
                }}
              >
                <Text style={[s.repeatBtnText, repeatType === opt.value && s.repeatBtnTextActive]}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {repeatType === 'custom' && (
            <View style={s.daysRow}>
              {DAYS_OF_WEEK.map((day, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={[s.dayBtn, selectedDays.includes(idx) && s.dayBtnActive]}
                  onPress={() => toggleDaySelection(idx)}
                >
                  <Text style={[s.dayBtnText, selectedDays.includes(idx) && s.dayBtnTextActive]}>
                    {day.slice(0, 3)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <TouchableOpacity
            style={[s.saveBtn, busy && { opacity: 0.5 }]}
            onPress={saveReminder}
            disabled={busy}
          >
            <Text style={s.saveBtnText}>
              {busy ? '⏳ Se salvează...' : '💾 Salvează Memento'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {reminders.length === 0 ? (
        <View style={s.emptyPanel}>
          <Text style={{ fontSize: 48, marginBottom: 12 }}>🔔</Text>
          <Text style={s.emptyTitle}>Niciun memento configurat</Text>
        </View>
      ) : (
        reminders.map((reminder) => (
          <View key={reminder.id} style={s.reminderCard}>
            <View style={s.reminderInfo}>
              <Text style={s.reminderTime}>
                {reminder.enabled ? '🔔' : '🔕'} {reminder.time}
              </Text>
              <Text style={s.reminderMsg}>💬 {reminder.message}</Text>
              <Text style={s.reminderDays}>🔄 {getDayLabel(reminder)}</Text>
            </View>
            <View style={s.reminderActions}>
              <Switch
                value={!!reminder.enabled}
                onValueChange={() => toggleReminder(reminder.id, reminder.enabled)}
                trackColor={{ false: '#6b7280', true: '#16a34a' }}
                thumbColor="#fff"
              />
              <TouchableOpacity style={s.deleteBtn} onPress={() => deleteReminder(reminder.id)}>
                <Text style={s.deleteBtnText}>🗑️</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}
      <View style={{ height: 30 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root:            { flex: 1, backgroundColor: COLORS.mainBg },
  headerRow:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  pageTitle:       { color: COLORS.textMain, fontWeight: '700', fontSize: 20 },
  addBtn:          { backgroundColor: COLORS.accent, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 9 },
  addBtnText:      { color: '#fff', fontWeight: '700' },
  panel:           { backgroundColor: COLORS.panelBg, borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: COLORS.border },
  sectionTitle:    { color: COLORS.textMain, fontWeight: '600', fontSize: 14, marginBottom: 8 },
  input:           { backgroundColor: COLORS.inputBg, borderRadius: 8, borderWidth: 1, borderColor: COLORS.border, color: COLORS.textMain, padding: 11, fontSize: 14, marginBottom: 14 },

  timeRow:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 6 },
  timeBox:   { alignItems: 'center' },
  timeLabel: { color: COLORS.textMuted, fontSize: 11, marginBottom: 4 },
  timeInput: {
    backgroundColor: COLORS.inputBg, borderRadius: 10,
    borderWidth: 2, borderColor: COLORS.border, color: COLORS.textMain,
    fontSize: 28, fontWeight: '700',
    paddingHorizontal: 18, paddingVertical: 10,
    textAlign: 'center', minWidth: 80,
  },
  timeColon: { color: COLORS.textMain, fontSize: 32, fontWeight: '700', marginTop: 18 },
  timeHint:  { color: COLORS.textMuted, fontSize: 12, textAlign: 'center', marginBottom: 14 },

  repeatRow:       { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  repeatBtn:       { backgroundColor: COLORS.inputBg, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: COLORS.border },
  repeatBtnActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  repeatBtnText:   { color: COLORS.textMuted, fontSize: 13 },
  repeatBtnTextActive:{ color: '#fff', fontWeight: '600' },
  daysRow:         { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  dayBtn:          { backgroundColor: COLORS.inputBg, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: COLORS.border },
  dayBtnActive:    { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  dayBtnText:      { color: COLORS.textMuted, fontSize: 12 },
  dayBtnTextActive:{ color: '#fff', fontWeight: '600' },
  saveBtn:         { backgroundColor: '#16a34a', borderRadius: 10, padding: 14, alignItems: 'center' },
  saveBtnText:     { color: '#fff', fontWeight: '700', fontSize: 15 },
  infoBox:         { backgroundColor: 'rgba(37,99,235,0.15)', borderRadius: 10, padding: 14, marginBottom: 14, borderWidth: 1, borderColor: 'rgba(37,99,235,0.3)' },
  infoTitle:       { color: COLORS.textMain, fontWeight: '700', marginBottom: 6 },
  infoText:        { color: COLORS.textMuted, fontSize: 13, marginBottom: 3 },
  emptyPanel:      { backgroundColor: COLORS.panelBg, borderRadius: 16, padding: 40, alignItems: 'center' },
  emptyTitle:      { color: COLORS.textMain, fontSize: 16, fontWeight: '700', marginBottom: 8 },
  reminderCard:    { backgroundColor: COLORS.panelBg, borderRadius: 14, padding: 16, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: COLORS.border },
  reminderInfo:    { flex: 1, marginRight: 10 },
  reminderTime:    { color: COLORS.textMain, fontWeight: '700', fontSize: 16, marginBottom: 4 },
  reminderMsg:     { color: COLORS.textMain, fontSize: 13, marginBottom: 4 },
  reminderDays:    { color: COLORS.textMuted, fontSize: 12 },
  reminderActions: { alignItems: 'center', gap: 10 },
  deleteBtn:       { backgroundColor: COLORS.danger, borderRadius: 8, padding: 8, paddingHorizontal: 12 },
  deleteBtnText:   { fontSize: 16 },
  permWarning:     { backgroundColor: 'rgba(245,158,11,0.15)', borderRadius: 10, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: '#f59e0b', flexDirection: 'row', alignItems: 'center', gap: 10 },
  permText:        { color: '#f59e0b', fontSize: 12, flex: 1 },
  permBtn:         { backgroundColor: '#f59e0b', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  permBtnText:     { color: '#fff', fontWeight: '700', fontSize: 12 },
});