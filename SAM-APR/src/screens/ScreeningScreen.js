/**
 * @fileoverview Depression Self-Screening screen of the SAM-APR application.
 * Displays a questionnaire with 14 symptoms on a 1-6 scale (Not at all -
 * Always). Supports saving as a Draft (partial completion) or full completion
 * with average score calculation and classification (No depression/Mild/Moderate/
 * Severe). Data is AES-CBC encrypted before sending to the server.
 * Detects suicidal risk if 'Suicidal Ideation' >= 5.
 * @author Farcas Alexandru
 */

import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet,
} from 'react-native';
import { COLORS, SYMPTOM_COLUMNS, VALUE_LABELS } from '../theme';
import { encryptData } from '../utils';
import { authFetch } from '../api';
import { confirmDialog, alertDialog } from '../utils-ui';

const VALUES = [1, 2, 3, 4, 5, 6];

/**
 * The screening screen. Manages value selection per symptom, score calculation,
 * saving (complete or draft) and resetting. If it receives
 * initialData, populates the fields for resuming a draft.
 *
 * @param {Object}      props
 * @param {Object}      props.user              The current user (for encryption and display).
 * @param {Function}    props.onHistoryUpdate   Callback called after saving for history refresh.
 * @param {Object|null} [props.initialData]     Data of a draft to continue (decrypted 'data' field).
 * @param {number|null} [props.draftId]         The current draft ID in the database (for deletion on completion).
 * @param {Function}    [props.onDraftCleared]  Callback on reset or completion (clears the active draft from App).
 * @param {Function}    [props.onDraftSaved]    Callback on draft save with the new ID: (newId) => void.
 * @returns {React.ReactElement}
 */
export default function ScreeningScreen({
  user,
  onHistoryUpdate,
  initialData   = null,
  draftId       = null,
  onDraftCleared,
  onDraftSaved,
}) {
  const [data, setData] = useState(initialData?.symptoms || {});

  useEffect(() => {
    if (initialData?.symptoms) {
      setData(initialData.symptoms);
    }
  }, [initialData]);

  const filled   = SYMPTOM_COLUMNS.filter(s => data[s] !== undefined).length;
  const progress = filled / SYMPTOM_COLUMNS.length;

  /**
   * Sets the value (1-6) for a given symptom in the local state.
   *
   * @param {string} symptom The symptom name (from SYMPTOM_COLUMNS).
   * @param {number} val     The selected value (1-6).
   * @returns {void}
   */
  const setValue = (symptom, val) =>
    setData(prev => ({ ...prev, [symptom]: val }));

  /**
   * Resets all symptom values to empty state and notifies the parent
   * that the active draft has been cleared.
   *
   * @returns {void}
   */
  const handleReset = () => {
    setData({});
    onDraftCleared?.();
  };

  /**
   * Deletes the current draft from the database before saving the finalized
   * version or a new draft. Called internally by save(). Ignores errors.
   *
   * @returns {Promise<void>}
   */
  const deleteDraftIfExists = async () => {
    if (!draftId) return;
    try {
      await authFetch(`/screenings/${draftId}`, { method: 'DELETE' });
    } catch (e) {
      console.warn('Nu s-a putut șterge draft-ul vechi:', e);
    }
  };

  /**
   * Saves the current screening, complete or as a draft. Calculates the average score
   * and classifies the state (No depression / Mild / Moderate / Severe). If
   * the screening is incomplete and isDraft=false, displays a confirmation dialog
   * for saving as a draft. Encrypts data with encryptData() before
   * sending. On full completion resets the form.
   *
   * @param {boolean} [isDraft=false] If true, saves as a partial draft.
   * @returns {Promise<void>}
   */
  const save = async (isDraft = false) => {
    if (!isDraft && filled < SYMPTOM_COLUMNS.length) {
      confirmDialog(
        'Screening incomplet',
        `Ai completat ${filled}/${SYMPTOM_COLUMNS.length} simptome.\nVrei să salvezi ca Draft?`,
        () => save(true),
        'Salvează Draft',
        'Anulează',
        false
      );
      return;
    }

    const avgScore = filled > 0
      ? SYMPTOM_COLUMNS.filter(s => data[s])
          .reduce((sum, s) => sum + data[s], 0) / filled
      : 0;

    let state = isDraft ? 'Draft' : 'No depression';
    if (!isDraft && filled === SYMPTOM_COLUMNS.length) {
      if (avgScore >= 4.5)      state = 'Severe';
      else if (avgScore >= 3.5) state = 'Moderate';
      else if (avgScore >= 2.5) state = 'Mild';
    }

    const suicidalRisk = (data['Suicidal Ideation'] || 0) >= 5;
    const result = {
      symptoms: data, state,
      avgScore: avgScore.toFixed(2),
      suicidalRisk, isDraft,
      completedCount: filled,
      totalCount: SYMPTOM_COLUMNS.length,
      timestamp: new Date().toISOString(),
    };

    try {
      if (draftId) {
        await deleteDraftIfExists();
      }
      const encryptedData = encryptData(result, user?.username || '');
      const res = await authFetch('/screenings', {
        method: 'POST',
        body:   JSON.stringify({
          encryptedData,
          state,
          avgScore,
        }),
      });

      if (res.ok) {
        if (isDraft) {
          try {
            const newEntry = await res.json();
            if (newEntry?.id) onDraftSaved?.(newEntry.id);
          } catch {}
          alertDialog('💾 Draft Salvat', 'Continuă din tab-ul Istoric oricând.');
        } else {
          alertDialog('✅ Screening Salvat', `Stare: ${state}\nScor mediu: ${avgScore.toFixed(2)}`);
          setData({});
          onDraftCleared?.();
        }
        onHistoryUpdate?.();
      } else {
        const txt = await res.text().catch(() => '');
        console.error('POST /screenings failed:', res.status, txt);
        alertDialog('Eroare', `Server: ${res.status}\n${txt}`);
      }
    } catch (e) {
      console.error('save screening network error:', e);
      alertDialog('Eroare de conexiune', 'Verifică IP-ul serverului în src/theme.js.');
    }
  };

  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 14 }}>
      {initialData && (
        <View style={s.draftBanner}>
          <Text style={s.draftBannerText}>
            ✏️ Continui un Draft salvat anterior. Completează restul simptomelor și apasă „Finalizează".
          </Text>
        </View>
      )}

      <View style={s.panel}>
        <Text style={s.title}>🩺 Self-Screening Depresie</Text>
        <View style={s.headerBtns}>
          <TouchableOpacity style={s.draftBtn} onPress={() => save(true)}>
            <Text style={s.btnTxt}>💾 Draft</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.resetBtn} onPress={handleReset}>
            <Text style={s.btnTxt}>🗑️ Reset</Text>
          </TouchableOpacity>
        </View>
        <Text style={s.progressLbl}>{filled} / {SYMPTOM_COLUMNS.length} completate</Text>
        <View style={s.progressBg}>
          <View style={[s.progressFill, { width: `${progress * 100}%` }]} />
        </View>
      </View>

      <View style={s.infoBox}>
        <Text style={s.infoTxt}>
          💡 <Text style={{ fontWeight: '700' }}>Tip:</Text> Apasă numărul (1-6) care descrie cel mai bine cum te simți.
          Poți salva ca Draft și continua mai târziu.
        </Text>
      </View>

      {SYMPTOM_COLUMNS.map(symptom => {
        const val  = data[symptom];
        const isOn = val !== undefined;
        return (
          <View key={symptom} style={[s.symCard, isOn && s.symCardFilled]}>
            <Text style={s.symName}>{isOn ? '✅ ' : '⭕ '}{symptom}</Text>

            <View style={s.btnRow}>
              {VALUES.map(n => {
                const active = val === n;
                return (
                  <TouchableOpacity
                    key={n}
                    style={[s.numBtn, active && s.numBtnActive]}
                    onPress={() => setValue(symptom, n)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.numBtnText, active && s.numBtnTextActive]}>
                      {n}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={isOn ? s.selectedLbl : s.placeholderLbl}>
              {isOn ? VALUE_LABELS[val] : 'Apasă un număr ↑'}
            </Text>
          </View>
        );
      })}

      <TouchableOpacity style={s.submitBtn} onPress={() => save(false)}>
        <Text style={s.submitBtnTxt}>✅ Finalizează & Salvează</Text>
      </TouchableOpacity>

      <View style={s.warning}>
        <Text style={s.warnTitle}>⚠️ Informații importante:</Text>
        <Text style={s.warnTxt}>• Acest test NU înlocuiește o evaluare medicală profesională</Text>
        <Text style={s.warnTxt}>• Rezultatele sunt criptate și salvate în siguranță</Text>
        <Text style={s.warnTxt}>• Gânduri suicidale? Sună imediat: <Text style={{ fontWeight: '700' }}>0800 801 200</Text></Text>
      </View>

      <View style={{ height: 30 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root:        { flex: 1, backgroundColor: COLORS.mainBg },

  draftBanner: {
    backgroundColor: 'rgba(124,58,237,0.18)',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#7c3aed',
  },
  draftBannerText: {
    color: '#c4b5fd',
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '600',
  },

  panel:       { backgroundColor: COLORS.panelBg, borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: COLORS.border },
  title:       { color: COLORS.textMain, fontWeight: '700', fontSize: 17, marginBottom: 12 },
  headerBtns:  { flexDirection: 'row', gap: 10, marginBottom: 12 },
  draftBtn:    { backgroundColor: '#d97706', borderRadius: 8, padding: 9, paddingHorizontal: 16 },
  resetBtn:    { backgroundColor: COLORS.danger, borderRadius: 8, padding: 9, paddingHorizontal: 16 },
  btnTxt:      { color: '#fff', fontWeight: '700' },
  progressLbl: { color: COLORS.textMuted, fontSize: 13, marginBottom: 6 },
  progressBg:  { backgroundColor: COLORS.inputBg, height: 10, borderRadius: 5, overflow: 'hidden' },
  progressFill:{ backgroundColor: COLORS.accent, height: '100%' },

  infoBox:     { backgroundColor: 'rgba(37,99,235,0.15)', borderRadius: 10, padding: 12, marginBottom: 14, borderWidth: 1, borderColor: 'rgba(37,99,235,0.3)' },
  infoTxt:     { color: COLORS.textMain, fontSize: 13, lineHeight: 20 },

  symCard:     {
    backgroundColor: 'rgba(37,48,90,0.3)',
    borderRadius: 12, padding: 14, marginBottom: 12,
    borderWidth: 1, borderColor: COLORS.border,
  },
  symCardFilled:{
    backgroundColor: COLORS.cardBg,
    borderColor: COLORS.accent, borderWidth: 2,
  },
  symName:     { color: COLORS.textMain, fontWeight: '600', fontSize: 14, marginBottom: 10 },

  btnRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
  },
  numBtn: {
    flex: 1,
    minHeight: 48,
    backgroundColor: COLORS.inputBg,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  numBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  numBtnText: {
    color: COLORS.textMuted,
    fontWeight: '700',
    fontSize: 16,
  },
  numBtnTextActive: {
    color: '#fff',
    fontSize: 18,
  },

  selectedLbl: {
    color: COLORS.accent,
    textAlign: 'center',
    fontWeight: '700',
    fontSize: 13,
    marginTop: 2,
  },
  placeholderLbl: {
    color: COLORS.textMuted,
    textAlign: 'center',
    fontStyle: 'italic',
    fontSize: 12,
    marginTop: 2,
  },

  submitBtn:   { backgroundColor: COLORS.accent, borderRadius: 12, padding: 16, alignItems: 'center', marginBottom: 16 },
  submitBtnTxt:{ color: '#fff', fontWeight: '700', fontSize: 16 },

  warning:     { backgroundColor: 'rgba(255,193,7,0.15)', borderRadius: 11, padding: 14, borderWidth: 1, borderColor: '#ffc107' },
  warnTitle:   { color: '#ffc107', fontWeight: '700', marginBottom: 8 },
  warnTxt:     { color: '#ffc107', fontSize: 13, marginBottom: 4 },
});