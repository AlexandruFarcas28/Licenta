/**
 * @fileoverview AI Chat screen of the SAM-APR application. Allows
 * conversation with the Sam AI assistant via text or voice (Whisper STT).
 * The AI response is displayed in the chat and sent to the robot to be spoken
 * aloud via the 'say:<message>' command. Displays the camera video stream
 * above the chat.
 * @author Farcas Alexandru
 */

import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  StyleSheet, KeyboardAvoidingView, Platform,
  PermissionsAndroid, Alert,
} from 'react-native';
import { Audio } from 'expo-av';
import { COLORS, CONFIG } from '../theme';
import MJPEGView from '../components/Mjpegview';

const KEYBOARD_OFFSET_ANDROID = 100;

/**
 * The Sam AI conversation screen. Manages text chat, audio recording
 * and Whisper transcription, sending the command to the AI and the robot's
 * voice response.
 *
 * @returns {React.ReactElement}
 */
export default function AIScreen() {
  const [prompt, setPrompt]             = useState('');
  const [messages, setMessages]         = useState([]);
  const [loading, setLoading]           = useState(false);
  const [isRecording, setIsRecording]   = useState(false);
  const [recordingObj, setRecordingObj] = useState(null);
  const scrollRef = useRef(null);

  useEffect(() => {
    return () => {
      if (recordingObj) recordingObj.stopAndUnloadAsync().catch(() => {});
    };
  }, [recordingObj]);

  /**
   * Adds a new message to the conversation history.
   *
   * @param {'user'|'sam'} role The role of the message sender.
   * @param {string}       text The message content.
   * @returns {void}
   */
  const addMsg = (role, text) =>
    setMessages(prev => [...prev, { role, text }]);

  /**
   * Starts audio recording after obtaining microphone permission.
   * On Android uses PermissionsAndroid; on iOS/web uses
   * Audio.requestPermissionsAsync(). Sets the prompt to '🎤 Recording...'.
   *
   * @returns {Promise<void>}
   */
  const startRecording = async () => {
    try {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          {
            title: 'Microphone Permission',
            message: 'The app needs microphone access for voice recognition.',
            buttonPositive: 'Allow',
            buttonNegative: 'Cancel',
          }
        );
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert('Permission denied', 'Go to Settings → Apps → Permissions → Microphone.');
          return;
        }
      } else {
        const { status } = await Audio.requestPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission denied', 'Enable microphone access in Settings.');
          return;
        }
      }

      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });

      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      setRecordingObj(recording);
      setIsRecording(true);
      setPrompt('🎤 Recording...');
    } catch (e) {
      Alert.alert('Microphone error', e.message);
    }
  };

  /**
   * Stops the current recording, obtains the audio file URI and sends
   * it to transcribeAudio(). Sets the prompt to the transcribed text.
   *
   * @returns {Promise<void>}
   */
  const stopRecording = async () => {
    if (!recordingObj) return;
    try {
      setIsRecording(false);
      setPrompt('⏳ Transcribing...');
      await recordingObj.stopAndUnloadAsync();
      const uri = recordingObj.getURI();
      setRecordingObj(null);
      const transcription = await transcribeAudio(uri);
      setPrompt(transcription || '');
    } catch {
      setPrompt('');
    }
  };

  /**
   * Sends the audio file to the /transcribe endpoint of the Flask AI server
   * using a multipart FormData. On web converts the blob URI to a real
   * Blob; on mobile sends directly as { uri, type, name }.
   *
   * @param {string} fileUri The URI of the recorded audio file.
   * @returns {Promise<string>} The transcribed text or '' on error.
   */
  const transcribeAudio = async (fileUri) => {
    try {
      const formData = new FormData();
      if (Platform.OS === 'web') {
        const response = await fetch(fileUri);
        const blob = await response.blob();
        formData.append('audio', blob, 'recording.webm');
      } else {
        formData.append('audio', { uri: fileUri, type: 'audio/m4a', name: 'recording.m4a' });
      }
      const res = await fetch(`${CONFIG.AI_BASE_URL}/transcribe`, { method: 'POST', body: formData });
      if (!res.ok) throw new Error(`Server ${res.status}: ${await res.text()}`);
      const data = await res.json();
      return data.text || '';
    } catch (e) {
      Alert.alert('Transcription failed',
        `${e.message}\n\nCheck:\n• Correct IP in CONFIG.AI_BASE_URL\n• Flask server running\n• Same Wi-Fi`);
      return '';
    }
  };

  /**
   * Sends the current text command from the prompt to the AI server (/ai-command).
   * Adds the user message to the chat, waits for the AI response, adds it
   * to the chat and sends the robot the 'say:<response>' command for TTS.
   * Blocks sending if the prompt is empty or loading=true.
   *
   * @returns {Promise<void>}
   */
  const sendCommand = async () => {
    const cmd = prompt.trim();
    if (!cmd || loading) return;
    setPrompt('');
    addMsg('user', cmd);
    setLoading(true);
    try {
      const res  = await fetch(CONFIG.AI_URL, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ command: cmd }),
      });
      const data = await res.json();
      addMsg('sam', data.msg);
      fetch(CONFIG.ROBOT_URL, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ command: `say:${data.msg}` }),
      }).catch(() => {});
    } catch {
      addMsg('sam', '❌ AI server not responding. Check your connection.');
    }
    setLoading(false);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
  };

  const cameraUri = useMemo(() => CONFIG.CAMERA_URL, []);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: COLORS.mainBg }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : KEYBOARD_OFFSET_ANDROID}
    >
      <View style={[s.outer, Platform.OS === 'web' && s.outerWeb]}>

        <View style={s.camWrap}>
          <MJPEGView
            uri={cameraUri}
            borderColor={COLORS.border}
            borderWidth={0}
            background="#10192e"
            maxWidth={500}
          />
        </View>

        <ScrollView
          ref={scrollRef}
          style={s.chat}
          contentContainerStyle={{ padding: 12 }}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          {messages.length === 0 && (
            <Text style={s.empty}>
              🤖 Type something or press the microphone to talk to Sam AI...
            </Text>
          )}
          {messages.map((m, i) => (
            <View key={i} style={[s.bubble, m.role === 'user' ? s.bubbleUser : s.bubbleSam]}>
              <Text style={s.bubbleLbl}>{m.role === 'user' ? '👤 You' : '🤖 Sam AI'}</Text>
              <Text style={s.bubbleTxt}>{m.text}</Text>
            </View>
          ))}
          {loading && (
            <View style={s.bubbleSam}>
              <Text style={s.bubbleLbl}>🤖 Sam AI</Text>
              <Text style={s.bubbleTxt}>⏳ Thinking...</Text>
            </View>
          )}
        </ScrollView>

        <View style={s.inputRow}>
          <TextInput
            style={s.input}
            value={prompt}
            onChangeText={setPrompt}
            placeholder="Ask Sam AI..."
            placeholderTextColor={COLORS.textMuted}
            returnKeyType="send"
            onSubmitEditing={sendCommand}
            editable={!loading && !isRecording}
            multiline
          />
          <TouchableOpacity
            style={[s.micBtn, isRecording && s.micBtnActive]}
            onPress={isRecording ? stopRecording : startRecording}
            disabled={loading}
          >
            <Text style={s.sendIcon}>{isRecording ? '⏹️' : '🎤'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.sendBtn, (!prompt.trim() || loading || isRecording) && { opacity: 0.4 }]}
            onPress={sendCommand}
            disabled={!prompt.trim() || loading || isRecording}
          >
            <Text style={s.sendIcon}>➤</Text>
          </TouchableOpacity>
        </View>

      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  outer:    { flex: 1, width: '100%' },
  outerWeb: { maxWidth: 900, width: '100%', alignSelf: 'center' },
  camWrap: {
    margin: 12, borderRadius: 14, overflow: 'hidden',
    backgroundColor: '#10192e',
    borderWidth: 2, borderColor: COLORS.border,
    alignSelf: 'center', width: '95%',
  },
  chat:       { flex: 1 },
  empty:      { color: COLORS.textMuted, textAlign: 'center', marginTop: 30, fontSize: 14 },
  bubble:     { borderRadius: 12, padding: 12, marginBottom: 10, maxWidth: '86%' },
  bubbleUser: { backgroundColor: COLORS.accent2, alignSelf: 'flex-end' },
  bubbleSam:  {
    backgroundColor: COLORS.cardBg, alignSelf: 'flex-start',
    borderWidth: 1, borderColor: COLORS.border,
  },
  bubbleLbl:  { color: COLORS.textMuted, fontSize: 11, marginBottom: 4 },
  bubbleTxt:  { color: COLORS.textMain, fontSize: 14, lineHeight: 20 },
  inputRow: {
    flexDirection: 'row', padding: 10, gap: 8,
    backgroundColor: COLORS.panelBg,
    borderTopWidth: 1, borderTopColor: COLORS.border,
  },
  input: {
    flex: 1,
    backgroundColor: COLORS.inputBg,
    borderRadius: 10, padding: 12,
    color: COLORS.textMain, fontSize: 14,
    borderWidth: 1, borderColor: COLORS.border,
    maxHeight: 100,
  },
  sendBtn: {
    backgroundColor: COLORS.accent, borderRadius: 10,
    width: 48, alignItems: 'center', justifyContent: 'center',
  },
  micBtn: {
    backgroundColor: COLORS.accent2, borderRadius: 10,
    width: 48, alignItems: 'center', justifyContent: 'center',
  },
  micBtnActive: { backgroundColor: COLORS.danger },
  sendIcon:     { color: '#fff', fontSize: 20 },
});