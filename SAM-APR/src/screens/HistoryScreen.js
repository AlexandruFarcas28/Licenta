/**
 * @fileoverview Screening History screen of the SAM-APR application.
 * Displays the list of screenings (completed and drafts) with the ability
 * to expand for per-symptom details, PDF export (native print on mobile
 * or new window on web), resume draft and delete with confirmation.
 * @author Farcas Alexandru
 */

import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet, Platform,
} from 'react-native';
import * as Print   from 'expo-print';
import * as Sharing from 'expo-sharing';

import { COLORS, SYMPTOM_COLUMNS, VALUE_LABELS } from '../theme';
import { authFetch } from '../api';
import { confirmDialog, alertDialog } from '../utils-ui';

/**
 * Returns the hex color for a screening state.
 *
 * @param {string} st The screening state ('Severe', 'Moderate', 'Mild', 'Draft', other values).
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
 * Formats an ISO 8601 timestamp into Romanian localized format (day, short month,
 * year, hour, minute).
 *
 * @param {string|null} iso ISO 8601 string or null.
 * @returns {string} Formatted date (e.g. '15 ian. 2025, 10:30') or '—'.
 */
const formatDate = (iso) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('ro-RO', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
};

/**
 * Builds the complete HTML of the PDF report for a screening. Includes
 * metadata (date, state, average score, completion), table with progress bars
 * per symptom, suicidal risk warning section and footer with
 * medical disclaimer. The style is optimized for printing (@media print).
 *
 * @param {Object} entry    The screening entry with the decrypted 'data' field.
 * @param {string} username The username displayed in the report.
 * @returns {string} Complete HTML document as a string.
 */
const buildHtmlReport = (entry, username) => {
  const sc        = stateColor(entry.state);
  const symptoms  = entry.data?.symptoms || {};
  const filled    = SYMPTOM_COLUMNS.filter(s => symptoms[s] !== undefined);
  const dateStr   = formatDate(entry.data?.timestamp);
  const avg       = entry.data?.avgScore || '—';
  const completed = entry.data?.completedCount || 0;
  const total     = entry.data?.totalCount || SYMPTOM_COLUMNS.length;
  const risk      = entry.data?.suicidalRisk;

  const rows = filled.map(sym => {
    const v   = symptoms[sym];
    const pct = (v / 6) * 100;
    const bg  = v >= 4 ? '#dc2626' : v >= 3 ? '#ea580c' : '#16a34a';
    return `
      <tr>
        <td style="width:38%; padding:8px; border-bottom:1px solid #eee;">${sym}</td>
        <td style="padding:8px; border-bottom:1px solid #eee;">
          <div style="background:#f3f4f6; border-radius:6px; height:14px; position:relative; width:200px;">
            <div style="background:${bg}; border-radius:6px; height:100%; width:${pct}%;"></div>
          </div>
        </td>
        <td style="width:35%; padding:8px; border-bottom:1px solid #eee; color:#555;">${VALUE_LABELS[v] || ''} <span style="color:#999">(${v}/6)</span></td>
      </tr>
    `;
  }).join('');

  return `
<!DOCTYPE html>
<html lang="ro">
<head>
<meta charset="UTF-8">
<title>Raport Screening ${dateStr}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; padding: 40px; color: #1a1a2e; line-height: 1.5; }
  h1   { color: #2476ff; margin: 0 0 4px 0; font-size: 26px; }
  .sub { color: #6b7280; font-size: 13px; margin-bottom: 30px; }
  .meta { background: #f9fafb; border-radius: 12px; padding: 18px; margin-bottom: 24px; }
  .meta-row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #e5e7eb; }
  .meta-row:last-child { border-bottom: none; }
  .meta-key { color: #6b7280; }
  .meta-val { font-weight: 600; }
  .badge { display: inline-block; padding: 5px 14px; border-radius: 8px; font-weight: 700;
           background: ${sc}22; color: ${sc}; border: 1px solid ${sc}; }
  table  { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th     { text-align: left; padding: 10px 8px; background: #f3f4f6; color: #374151; font-size: 13px; }
  ${risk ? `
  .warning { background: #fee2e2; border-left: 5px solid #dc2626; padding: 16px;
             margin: 24px 0; border-radius: 8px; }
  .warning strong { color: #dc2626; }
  ` : ''}
  .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #e5e7eb;
            color: #9ca3af; font-size: 11px; text-align: center; }
  @media print {
    body { padding: 20px; }
  }
</style>
</head>
<body>

  <h1>Raport testare</h1>
  <div class="sub">Generat de SAM-APR pentru <strong>${username}</strong></div>

  <div class="meta">
    <div class="meta-row"><span class="meta-key">Data evaluării</span><span class="meta-val">${dateStr}</span></div>
    <div class="meta-row"><span class="meta-key">Stare</span><span class="meta-val"><span class="badge">${entry.state}</span></span></div>
    <div class="meta-row"><span class="meta-key">Scor mediu</span><span class="meta-val">${avg} / 6</span></div>
    <div class="meta-row"><span class="meta-key">Simptome completate</span><span class="meta-val">${completed} / ${total}</span></div>
  </div>

  <h2 style="font-size:18px; margin-top:30px;">Detaliu simptome</h2>
  <table>
    <thead>
      <tr>
        <th>Simptom</th>
        <th>Intensitate</th>
        <th>Descriere</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="3" style="padding:20px; text-align:center; color:#9ca3af;">Niciun simptom completat</td></tr>'}
    </tbody>
  </table>

  <div class="footer">
    Acest raport NU înlocuiește o evaluare medicală profesională.<br>
    Document generat automat de SAM-APR.
  </div>

</body>
</html>
  `;
};

/**
 * Exports a screening as PDF. On web opens the HTML in a new window
 * and triggers print(). On mobile generates a PDF file with expo-print and
 * shares it via expo-sharing if available.
 *
 * @param {Object} entry    The screening entry.
 * @param {string} username The username for the report.
 * @returns {Promise<void>}
 */
const exportPDF = async (entry, username) => {
  const html = buildHtmlReport(entry, username);

  if (Platform.OS === 'web') {
    const win = window.open('', '_blank', 'width=900,height=1100');
    if (!win) {
      alertDialog('Pop-up blocat', 'Browser-ul a blocat fereastra. Permite pop-up-uri pentru acest site și încearcă din nou.');
      return;
    }
    win.document.write(html);
    win.document.close();
    setTimeout(() => {
      try { win.focus(); win.print(); } catch (e) { console.error('Print failed:', e); }
    }, 400);
    return;
  }

  try {
    const { uri } = await Print.printToFileAsync({ html, base64: false });
    console.log('[pdf] generated:', uri);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, {
        UTI:        'com.adobe.pdf',
        mimeType:   'application/pdf',
        dialogTitle: 'Salvează raport screening',
      });
    } else {
      alertDialog('PDF generat', `Salvat la:\n${uri}`);
    }
  } catch (e) {
    console.error('[pdf] error:', e);
    alertDialog('Eroare PDF', e.message);
  }
};

/**
 * The screening history screen. Displays collapsible cards for
 * each entry with actions: Resume (draft), PDF, Details, Delete.
 *
 * @param {Object}   props
 * @param {Object[]} props.screeningHistory  List of screenings (with decrypted 'data').
 * @param {Object}   props.user              The current user.
 * @param {Function} props.onUpdate          Callback for reloading the history after deletion.
 * @param {Function} props.onContinueDraft   Callback to continue a draft: (entry) => void.
 * @returns {React.ReactElement}
 */
export default function HistoryScreen({ screeningHistory, user, onUpdate, onContinueDraft }) {
  const [expandedId, setExpandedId] = useState(null);

  const toggleExpand = (id) =>
    setExpandedId(prev => (prev === id ? null : id));

  const deleteScreening = (id) => {
    confirmDialog(
      'Șterge',
      'Ești sigur că vrei să ștergi acest screening?',
      async () => {
        try {
          const res = await authFetch(`/screenings/${id}`, { method: 'DELETE' });
          if (res.ok) {
            if (onUpdate) await onUpdate();
          } else {
            const txt = await res.text().catch(() => '');
            console.error('DELETE /screenings failed:', res.status, txt);
            if (res.status === 404) {
              alertDialog('Eroare', 'Screening-ul nu îți aparține sau nu mai există.');
            } else {
              alertDialog('Eroare', `Server: ${res.status}\n${txt}`);
            }
          }
        } catch (e) {
          console.error('deleteScreening network error:', e);
          alertDialog('Eroare rețea', e.message);
        }
      },
      'Șterge', 'Anulează', true
    );
  };

  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 14 }}>
      <View style={s.headerRow}>
        <Text style={s.pageTitle}>📋 Istoric screening-uri</Text>
        <Text style={s.countBadge}>{screeningHistory.length}</Text>
      </View>

      {screeningHistory.length === 0 ? (
        <View style={s.empty}>
          <Text style={{ fontSize: 48, marginBottom: 14 }}>📋</Text>
          <Text style={s.emptyTitle}>Niciun screening salvat</Text>
          <Text style={s.emptySub}>Completează primul din tab-ul 🩺 Screening</Text>
        </View>
      ) : (
        screeningHistory.map((entry, idx) => {
          const sc        = stateColor(entry.state);
          const isOpen    = expandedId === entry.id;
          const symptoms  = entry.data?.symptoms || {};
          const filledSym = SYMPTOM_COLUMNS.filter(sym => symptoms[sym]);
          const isDraft   = entry.state === 'Draft';

          return (
            <View key={entry.id || idx} style={s.card}>
            
              <TouchableOpacity
                style={s.cardHead}
                onPress={() => toggleExpand(entry.id)}
                activeOpacity={0.7}
              >
                <View style={s.headLeft}>
                  <View style={[s.badge, { backgroundColor: sc + '22', borderColor: sc }]}>
                    <Text style={[s.badgeTxt, { color: sc }]}>{entry.state}</Text>
                  </View>
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <Text style={s.dateTxt}>{formatDate(entry.data?.timestamp)}</Text>
                    <Text style={s.subInfo}>
                      Scor {entry.data?.avgScore || '—'}/6  •  {entry.data?.completedCount || 0}/{entry.data?.totalCount || SYMPTOM_COLUMNS.length}
                      {entry.data?.suicidalRisk ? '  •  ⚠️ Risc' : ''}
                    </Text>
                  </View>
                </View>
                <Text style={s.chevron}>{isOpen ? '▲' : '▼'}</Text>
              </TouchableOpacity>

             
              <View style={s.actionRow}>
              
                {isDraft && (
                  <TouchableOpacity
                    style={[s.actionBtn, s.continueBtn]}
                    onPress={() => onContinueDraft?.(entry)}
                  >
                    <Text style={s.actionTxt}>✏️ Continuă</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={[s.actionBtn, s.pdfBtn]}
                  onPress={() => exportPDF(entry, user?.username || 'utilizator')}
                >
                  <Text style={s.actionTxt}>📄 PDF</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[s.actionBtn, s.detailsBtn]}
                  onPress={() => toggleExpand(entry.id)}
                >
                  <Text style={s.actionTxt}>{isOpen ? '👁 Ascunde' : '👁 Detalii'}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[s.actionBtn, s.delBtn]}
                  onPress={() => deleteScreening(entry.id)}
                >
                  <Text style={s.actionTxt}>🗑️</Text>
                </TouchableOpacity>
              </View>

              
              {isOpen && (
                <View style={s.expandPanel}>
                  {entry.data?.suicidalRisk && (
                    <View style={s.riskBox}>
                      <Text style={s.riskTitle}>⚠️ Risc suicidar detectat</Text>
                      <Text style={s.riskTxt}>Telefonul Sufletului: 0800 801 200</Text>
                    </View>
                  )}

                  {filledSym.length > 0 ? (
                    filledSym.map(sym => {
                      const v  = symptoms[sym];
                      const bc = v >= 4 ? '#dc2626' : v >= 3 ? '#ea580c' : '#16a34a';
                      return (
                        <View key={sym} style={s.symRow}>
                          <Text style={s.symName} numberOfLines={1}>{sym}</Text>
                          <View style={s.bar}>
                            <View style={[s.barFill, { width: `${(v / 6) * 100}%`, backgroundColor: bc }]} />
                          </View>
                          <Text style={s.symVal}>{VALUE_LABELS[v]}</Text>
                        </View>
                      );
                    })
                  ) : (
                    <Text style={s.emptyDetails}>Niciun simptom completat (Draft gol)</Text>
                  )}
                </View>
              )}
            </View>
          );
        })
      )}

      <View style={{ height: 30 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root:       { flex: 1, backgroundColor: COLORS.mainBg },
  headerRow:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  pageTitle:  { color: COLORS.textMain, fontWeight: '700', fontSize: 20 },
  countBadge: {
    color: COLORS.accent, fontSize: 13, fontWeight: '700',
    backgroundColor: 'rgba(36,118,255,0.15)',
    paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12,
  },
  empty:      { backgroundColor: COLORS.panelBg, borderRadius: 16, padding: 44, alignItems: 'center' },
  emptyTitle: { color: COLORS.textMain, fontSize: 16, fontWeight: '700', marginBottom: 8 },
  emptySub:   { color: COLORS.textMuted, textAlign: 'center', fontSize: 13 },

  card: {
    backgroundColor: COLORS.panelBg,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1, borderColor: COLORS.border,
    overflow: 'hidden',
  },

  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
  },
  headLeft:  { flex: 1, flexDirection: 'row', alignItems: 'center' },
  badge:     { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, alignSelf: 'flex-start' },
  badgeTxt:  { fontWeight: '700', fontSize: 12 },
  dateTxt:   { color: COLORS.textMain, fontSize: 13, fontWeight: '600' },
  subInfo:   { color: COLORS.textMuted, fontSize: 11, marginTop: 2 },
  chevron:   { color: COLORS.textMuted, fontSize: 12, marginLeft: 8 },

  actionRow: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 8,
    flexWrap: 'wrap',
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 72,
  },
  continueBtn: { backgroundColor: '#7c3aed' },
  pdfBtn:      { backgroundColor: '#16a34a' },
  detailsBtn:  { backgroundColor: COLORS.accent2 },
  delBtn:      { backgroundColor: COLORS.danger, flex: 0.5 },
  actionTxt:   { color: '#fff', fontWeight: '700', fontSize: 13 },

  expandPanel: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  riskBox: {
    backgroundColor: 'rgba(220,38,38,0.15)',
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1, borderColor: '#dc2626',
  },
  riskTitle: { color: '#dc2626', fontWeight: '700', fontSize: 13 },
  riskTxt:   { color: '#dc2626', fontSize: 12, marginTop: 2 },

  symRow:    { flexDirection: 'row', alignItems: 'center', marginBottom: 6, gap: 8 },
  symName:   { color: COLORS.textMuted, fontSize: 11, width: 110 },
  bar:       { flex: 1, height: 8, backgroundColor: COLORS.inputBg, borderRadius: 4, overflow: 'hidden' },
  barFill:   { height: '100%', borderRadius: 4 },
  symVal:    { color: COLORS.textMuted, fontSize: 10, width: 70, textAlign: 'right' },

  emptyDetails: { color: COLORS.textMuted, fontStyle: 'italic', fontSize: 12, textAlign: 'center', padding: 14 },
});