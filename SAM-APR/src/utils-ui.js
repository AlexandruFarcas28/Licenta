/**
 * @fileoverview Utilities for cross-platform confirmation and alert dialogs
 * in the SAM-APR application. On web uses native window.confirm/window.alert,
 * and on iOS/Android uses Alert from React Native.
 * @author Farcas Alexandru
 */

import { Alert, Platform } from 'react-native';

/**
 * Displays a confirmation dialog with OK/Cancel buttons. On web uses
 * window.confirm(), on mobile uses Alert.alert() from React Native.
 * Calls onConfirm() only if the user confirms.
 *
 * @param {string}   title          The dialog title.
 * @param {string}   message        The descriptive dialog message.
 * @param {Function} onConfirm      Callback called on confirmation.
 * @param {string}   [confirmLabel='OK']       The text of the confirm button.
 * @param {string}   [cancelLabel='Anulează']  The text of the cancel button.
 * @param {boolean}  [destructive=true]        If true, the confirm button
 *   appears with 'destructive' style on iOS (red).
 * @returns {void}
 */
export function confirmDialog(title, message, onConfirm,
                              confirmLabel = 'OK',
                              cancelLabel  = 'Anulează',
                              destructive  = true) {
  if (Platform.OS === 'web') {
    const ok = window.confirm(`${title}\n\n${message}`);
    if (ok) {
      try { onConfirm(); } catch (e) { console.error('confirmDialog onConfirm error:', e); }
    }
  } else {
    Alert.alert(title, message, [
      { text: cancelLabel, style: 'cancel' },
      {
        text:    confirmLabel,
        style:   destructive ? 'destructive' : 'default',
        onPress: onConfirm,
      },
    ]);
  }
}

/**
 * Displays a simple information dialog (a single OK button). On web
 * uses window.alert(), on mobile uses Alert.alert() from React Native.
 *
 * @param {string} title     The alert title (or main text on web).
 * @param {string} [message=''] The secondary message of the alert.
 * @returns {void}
 */
export function alertDialog(title, message = '') {
  if (Platform.OS === 'web') {
    window.alert(message ? `${title}\n\n${message}` : title);
  } else {
    Alert.alert(title, message);
  }
}