/**
 * @fileoverview User Manual screen of the SAM-APR application. Displays
 * a static list of sections (Screening, Dashboard, Reminders, Robot Control,
 * AI Assistant, Video Camera, SLAM Mapping) with numbered steps and optional notes.
 * Content is defined in the SECTIONS constant and requires no data from the server.
 * @author Farcas Alexandru
 */

// src/screens/ManualScreen.js
// =========================================================================
//  User manual for the SAM application
// =========================================================================

import React from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { COLORS } from '../theme';

// ============ MANUAL DATA ============
const SECTIONS = [
  {
    icon: '🩺',
    title: 'Screening Mental',
    intro: 'Testul evaluează 14 simptome pe o scală de la 1 la 6.',
    steps: [
      'Selectează tab-ul "Screening" din meniul principal.',
      'Răspunde la cele 14 întrebări — alunecă bara pentru fiecare simptom.',
      'Apasă "Finalizează" pentru a calcula scorul, sau "Salvează ca Draft" pentru a continua mai târziu.',
      'Sistemul îți afișează încadrarea: No depression, Mild, Moderate sau Severe.',
      'Poți exporta rezultatul ca raport PDF pentru a-l trimite unui cadru medical.',
    ],
  },
  {
    icon: '📊',
    title: 'Dashboard & Istoric',
    intro: 'Vezi evoluția stării tale în timp.',
    steps: [
      'Tab-ul "Dashboard" arată ultimele 5 screening-uri completate.',
      'Selectează simptomele pe care vrei să le urmărești apăsând pe ele.',
      'Folosește butoanele "Toate", "Niciuna" sau "Default" pentru a configura rapid.',
      'Setările tale se salvează automat pentru sesiunea următoare.',
    ],
  },
  {
    icon: '⏰',
    title: 'Mementouri',
    intro: 'Programează alerte care sună atât pe telefon, cât și prin vocea robotului.',
    steps: [
      'Tab-ul "Mementouri" îți permite să adaugi noi alerte.',
      'Setează ora, minutul, mesajul și zilele de repetare.',
      'Apasă "Salvează Memento" pentru a-l activa.',
      'Folosește toggle-ul pentru a dezactiva temporar un memento fără a-l șterge.',
      'Apasă iconița coș pentru ștergere definitivă.',
    ],
  },
  {
    icon: '🤖',
    title: 'Control Robot',
    intro: 'Mișcă robotul manual sau lasă-l să exploreze autonom.',
    steps: [
      'Tab-ul "Robot" deschide panoul de control.',
      'Folosește butoanele D-Pad (sus, jos, stânga, dreapta) pentru control manual.',
      'Activează "Mod Autonom" pentru ca robotul să se miște singur, evitând obstacolele.',
      'Jurnalul de activitate îți arată fiecare comandă trimisă și răspunsul primit.',
    ],
  },
  {
    icon: '💬',
    title: 'Asistent AI',
    intro: 'Vorbește cu robotul prin text sau voce.',
    steps: [
      'Tab-ul "AI" deschide chat-ul conversațional.',
      'Scrie un mesaj sau apasă butonul microfon pentru a vorbi.',
      'Robotul îți răspunde atât în chat, cât și vocal prin difuzor.',
      'Pentru voce, vorbește clar, la o distanță de 30-50 cm de telefon.',
    ],
  },
  {
    icon: '📹',
    title: 'Cameră Video și Detecție Obiecte',
    intro: 'Vezi mediul prin camera robotului, cu opțiune de detecție automată.',
    steps: [
      'În tab-ul "Robot", fluxul video apare în partea de sus.',
      'Activează detecția YOLO pentru ca obiectele să fie marcate cu chenare.',
      'Dezactivează detecția pentru a reduce consumul de resurse al robotului.',
      'Sistemul oprește automat detecția pe întuneric, dacă activezi opțiunea respectivă.',
    ],
  },
  {
    icon: '🗺️',
    title: 'Mapare SLAM',
    intro: 'Robotul explorează autonom o încăpere și construiește o hartă 3D.',
    steps: [
      'Tab-ul "SLAM" îți oferă controlul algoritmului de mapare.',
      'Apasă "Start Scanare" pentru a începe explorarea.',
      'În timpul mapării, controlul manual al robotului este blocat.',
      'Apasă "Oprire" oricând pentru a finaliza procesul.',
      'Selectează modul Aria (nor complet) sau Contur (doar perimetrul) și descarcă fișierul .PLY.',
    ],
  },
];

/**
 * The static manual screen of the application. Renders sections from SECTIONS
 * as panels with icon, title, introduction and numbered steps list.
 *
 * @returns {React.ReactElement}
 */
export default function ManualScreen() {
  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 14 }}>
      <Text style={s.pageTitle}>📖 Manual de Utilizare</Text>

      <View style={s.welcomePanel}>
        <Text style={s.welcomeText}>
          Bun venit în aplicația SAM! Acest manual îți prezintă pas cu pas toate funcționalitățile
          sistemului. Parcurge fiecare secțiune pentru a înțelege cum să utilizezi aplicația
          și robotul SAM.
        </Text>
      </View>

      {SECTIONS.map((sec, idx) => (
        <View key={idx} style={s.panel}>
          <View style={s.headerRow}>
            <Text style={s.sectionIcon}>{sec.icon}</Text>
            <Text style={s.sectionTitle}>{sec.title}</Text>
          </View>

          <Text style={s.intro}>{sec.intro}</Text>

          {sec.steps.map((step, i) => (
            <View key={i} style={s.stepRow}>
              <Text style={s.stepNum}>{i + 1}.</Text>
              <Text style={s.stepText}>{step}</Text>
            </View>
          ))}

          {sec.note && (
            <View style={s.noteBox}>
              <Text style={s.noteIcon}>💡</Text>
              <Text style={s.noteText}>{sec.note}</Text>
            </View>
          )}
        </View>
      ))}


      <View style={{ height: 30 }} />
    </ScrollView>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.mainBg },
  pageTitle: {
    color: COLORS.textMain,
    fontWeight: '700',
    fontSize: 22,
    marginBottom: 14,
  },

  welcomePanel: {
    backgroundColor: COLORS.accent,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  welcomeText: {
    color: '#fff',
    fontSize: 14,
    lineHeight: 20,
  },

  panel: {
    backgroundColor: COLORS.panelBg,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
  },

  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 10,
  },
  sectionIcon: { fontSize: 26 },
  sectionTitle: {
    color: COLORS.textMain,
    fontWeight: '700',
    fontSize: 17,
    flex: 1,
  },

  intro: {
    color: COLORS.textMuted,
    fontSize: 13,
    fontStyle: 'italic',
    marginBottom: 12,
    lineHeight: 18,
  },

  stepRow: {
    flexDirection: 'row',
    marginBottom: 8,
    gap: 8,
  },
  stepNum: {
    color: COLORS.accent,
    fontWeight: '700',
    fontSize: 13,
    minWidth: 20,
  },
  stepText: {
    color: COLORS.textMain,
    fontSize: 13,
    flex: 1,
    lineHeight: 19,
  },

  noteBox: {
    flexDirection: 'row',
    backgroundColor: COLORS.inputBg,
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
    gap: 8,
    borderLeftWidth: 3,
    borderLeftColor: COLORS.accent,
  },
  noteIcon: { fontSize: 16 },
  noteText: {
    color: COLORS.textMuted,
    fontSize: 12,
    flex: 1,
    lineHeight: 16,
    fontStyle: 'italic',
  },

  footer: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  footerText: {
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
    fontStyle: 'italic',
  },
});