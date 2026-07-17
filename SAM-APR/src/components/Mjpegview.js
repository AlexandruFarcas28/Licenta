/**
 * @fileoverview React Native component for displaying an MJPEG
 * (Motion JPEG) video stream from the robot camera. On native platforms
 * (Android/iOS) uses react-native-webview to render an <img> tag
 * in inline HTML. On web uses a native <img> element directly.
 * Displays an error message if the stream cannot be accessed.
 * @author Farcas Alexandru
 */

import React, { useMemo, useState } from 'react';
import { View, Text, Platform, StyleSheet, ActivityIndicator } from 'react-native';

let WebView = null;
if (Platform.OS !== 'web') {
  try {
    WebView = require('react-native-webview').WebView;
  } catch (e) {
    console.warn(
      'react-native-webview nu e instalat. Rulează:\n' +
      '  npx expo install react-native-webview\n' +
      'apoi expo run:android.'
    );
  }
}

/**
 * Component for playing an MJPEG stream from the robot camera.
 * Automatically selects the appropriate renderer based on the platform:
 * - Web: native <img> element with onError handler.
 * - Android/iOS: WebView with inline HTML that displays <img src={uri}>.
 * - If react-native-webview is not installed: warning message with instructions.
 *
 * @param {object}  props
 * @param {string}  props.uri            The MJPEG stream URL.
 * @param {object}  [props.style]        Additional styles for the outer container.
 * @param {string}  [props.borderColor='#20304f'] The container border color.
 * @param {number}  [props.borderWidth=2]         The container border width.
 * @param {string}  [props.background='#10192e']  The container background color.
 * @param {number}  [props.maxWidth=600]           The maximum container width (px).
 * @param {React.ReactNode} [props.overlay]        Optional element overlaid on the stream.
 * @returns {React.ReactElement}
 */
export default function MJPEGView({
  uri,
  style,
  borderColor = '#20304f',
  borderWidth = 2,
  background  = '#10192e',
  maxWidth    = 600,
  overlay,
}) {
  const [hasError, setHasError] = useState(false);

  const html = useMemo(() => `
    <!DOCTYPE html>
    <html>
    <head>
      <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no" />
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        html, body {
          width: 100%; height: 100%;
          background: ${background};
          overflow: hidden;
          display: flex; align-items: center; justify-content: center;
        }
        img { width: 100%; height: 100%; object-fit: contain; display: block; }
        .err {
          color: #c95050; font-family: -apple-system, system-ui, sans-serif;
          font-size: 14px; text-align: center; padding: 20px;
        }
      </style>
    </head>
    <body>
      <img id="cam" src="${uri}"
           onerror="this.style.display='none';
                    document.body.innerHTML='<div class=&quot;err&quot;>📷 Conexiune cameră eșuată<br/><small style=&quot;opacity:0.6&quot;>${uri.replace(/'/g, "\\'")}</small></div>';
                    window.ReactNativeWebView && window.ReactNativeWebView.postMessage('error');" />
    </body>
    </html>
  `, [uri, background]);

  const containerStyle = [
    styles.container,
    { borderColor, borderWidth, backgroundColor: background, maxWidth },
    style,
  ];

  if (Platform.OS === 'web') {
    return (
      <View style={containerStyle}>
        {React.createElement('img', {
          src: uri,
          alt: 'Camera Feed',
          style: { width: '100%', height: '100%', objectFit: 'contain', display: 'block' },
          onError: () => setHasError(true),
        })}
        {hasError && (
          <View style={styles.errBox}>
            <Text style={styles.errText}>📷 Conexiune cameră eșuată</Text>
          </View>
        )}
        {overlay}
      </View>
    );
  }

  if (!WebView) {
    return (
      <View style={[containerStyle, styles.warnBox]}>
        <Text style={styles.warnTitle}>⚠️ react-native-webview lipsește</Text>
        <Text style={styles.warnText}>Rulează:</Text>
        <Text style={styles.warnCode}>npx expo install react-native-webview</Text>
        <Text style={styles.warnText}>apoi expo run:android</Text>
      </View>
    );
  }

  return (
    <View style={containerStyle}>
      <WebView
        originWhitelist={['*']}
        source={{ html, baseUrl: uri }}
        style={styles.webview}
        scalesPageToFit={false}
        scrollEnabled={false}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        javaScriptEnabled={true}
        domStorageEnabled={false}
        mixedContentMode="always"
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        androidLayerType="hardware"
        cacheEnabled={false}
        startInLoadingState={true}
        renderLoading={() => (
          <View style={styles.loading}>
            <ActivityIndicator color="#2476ff" size="large" />
            <Text style={styles.loadingText}>Conectare cameră…</Text>
          </View>
        )}
        onMessage={(e) => {
          if (e?.nativeEvent?.data === 'error') setHasError(true);
        }}
      />
      {overlay}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width:        '100%',
    aspectRatio:  4 / 3,
    borderRadius: 14,
    overflow:     'hidden',
    position:     'relative',
    alignSelf:    'center',
  },
  webview: { flex: 1, backgroundColor: 'transparent' },
  loading: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  loadingText: { color: '#7a8bb3', marginTop: 8, fontSize: 13 },
  errBox: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(16, 25, 46, 0.85)',
  },
  errText: { color: '#c95050', fontSize: 14 },
  warnBox: { alignItems: 'center', justifyContent: 'center', padding: 20 },
  warnTitle: { color: '#ffaa00', fontWeight: '700', fontSize: 14, marginBottom: 10 },
  warnText: { color: '#7a8bb3', fontSize: 12, textAlign: 'center', marginVertical: 4 },
  warnCode: {
    color: '#2476ff',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    backgroundColor: 'rgba(36, 118, 255, 0.1)',
    padding: 8, borderRadius: 6, marginVertical: 4,
  },
});
