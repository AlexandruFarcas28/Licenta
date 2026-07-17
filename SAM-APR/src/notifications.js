/**
 * @fileoverview Module for scheduling and managing local Expo notifications
 * in the SAM-APR application. Supports daily and weekly notifications based
 * on reminder configuration. Notification IDs are persisted in
 * AsyncStorage (key 'notif:<reminderId>') to allow their cancellation.
 * @author Farcas Alexandru
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const CHANNEL_ID = 'reminders';

const TRIGGER_TYPES = Notifications.SchedulableTriggerInputTypes || {
  DAILY:         'daily',
  WEEKLY:        'weekly',
  TIME_INTERVAL: 'timeInterval',
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList:   true,
    shouldPlaySound:  true,
    shouldSetBadge:   false,
  }),
});

/**
 * Creates the Android 'reminders' notification channel with MAX priority,
 * vibrations and lights enabled. Does nothing on non-Android platforms.
 *
 * @returns {Promise<void>}
 */
export async function setupNotificationChannel() {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name:              'Memento-uri SAM',
      importance:        Notifications.AndroidImportance.MAX, 
      vibrationPattern:  [0, 250, 250, 250],
      lightColor:        '#2476ff',
      sound:             'default',
      enableVibrate:     true,
      enableLights:      true,
      showBadge:         true,
      bypassDnd:         false,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  } catch (e) {
    console.warn('setupNotificationChannel:', e);
  }
}

/**
 * Requests the user's permission for local notifications (alert, badge,
 * sound). First checks existing permissions and makes the request only if
 * not already granted.
 *
 * @returns {Promise<boolean>} true if permission was granted, false otherwise.
 */
export async function requestPermissions() {
  try {
    const { status: existing } = await Notifications.getPermissionsAsync();
    let final = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
      final = status;
    }
    return final === 'granted';
  } catch (e) {
    console.warn('requestPermissions:', e);
    return false;
  }
}

/**
 * Builds the trigger object for a recurring daily notification.
 * On Android adds channelId for the 'reminders' channel.
 *
 * @param {number} hour   The trigger hour (0-23).
 * @param {number} minute The trigger minute (0-59).
 * @returns {Object} The trigger object compatible with Expo Notifications.
 */
function buildDailyTrigger(hour, minute) {
  const t = { type: TRIGGER_TYPES.DAILY, hour, minute };
  if (Platform.OS === 'android') t.channelId = CHANNEL_ID;
  return t;
}

/**
 * Builds the trigger object for a recurring weekly notification.
 * On Android adds channelId. weekday is indexed from 1 (Monday) to 7 (Sunday)
 * following the Expo convention (different from JS Date.getDay()).
 *
 * @param {number} weekday Day of the week in Expo format (1=Monday, 7=Sunday).
 * @param {number} hour    The trigger hour (0-23).
 * @param {number} minute  The trigger minute (0-59).
 * @returns {Object} The trigger object compatible with Expo Notifications.
 */
function buildWeeklyTrigger(weekday, hour, minute) {
  const t = { type: TRIGGER_TYPES.WEEKLY, weekday, hour, minute };
  if (Platform.OS === 'android') t.channelId = CHANNEL_ID;
  return t;
}

/**
 * Builds the notification content object with title, body, sound
 * and Android-specific options (channel, vibrations).
 *
 * @param {string} message The message text to display in the notification.
 * @returns {Object} The content object compatible with Expo Notifications.
 */
function buildContent(message) {
  return {
    title:    '🔔 Memento SAM',
    body:     message || '',
    sound:    'default',
    priority: Notifications.AndroidNotificationPriority.MAX, 
    ...(Platform.OS === 'android' ? {
      channelId: CHANNEL_ID,
      vibrate:   [0, 250, 250, 250],
      sticky:    false,
    } : {}),
  };
}

/**
 * Schedules local notifications for a given reminder. If all 7 days
 * are selected, a single DAILY notification is created; otherwise a
 * WEEKLY notification is created for each selected day. The generated IDs are
 * saved in AsyncStorage at key 'notif:<reminder.id>'.
 *
 * @param {Object} reminder           The reminder object.
 * @param {string} reminder.id        The reminder's ID in the database.
 * @param {string} reminder.time      The time in 'HH:MM' format.
 * @param {string} reminder.message   The notification text.
 * @param {string} reminder.repeatType The repeat type ('daily', 'weekdays', 'weekend', 'custom').
 * @param {string|number[]} [reminder.selectedDays] The selected days (JS array or JSON string).
 * @returns {Promise<string[]>} List of scheduled notification IDs.
 */
export async function scheduleReminder(reminder) {
  const [hour, minute] = (reminder.time || '00:00').split(':').map(Number);
  if (isNaN(hour) || isNaN(minute)) return [];

  let days = [];
  if (reminder.repeatType === 'daily')         days = [0,1,2,3,4,5,6];
  else if (reminder.repeatType === 'weekdays') days = [1,2,3,4,5];
  else if (reminder.repeatType === 'weekend')  days = [0,6];
  else {
    try {
      const parsed = typeof reminder.selectedDays === 'string'
        ? JSON.parse(reminder.selectedDays)
        : (reminder.selectedDays || []);
      days = Array.isArray(parsed) ? parsed : [];
    } catch { days = []; }
  }
  if (days.length === 0) return [];

  const content = buildContent(reminder.message);
  const ids = [];

  if (days.length === 7) {
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content, trigger: buildDailyTrigger(hour, minute),
      });
      ids.push(id);
      console.log('[notif] DAILY scheduled, id:', id);
    } catch (e) { console.warn('scheduleReminder DAILY:', e); }
  } else {
    for (const dayIdx of days) {
      const expoWeekday = dayIdx + 1;
      try {
        const id = await Notifications.scheduleNotificationAsync({
          content, trigger: buildWeeklyTrigger(expoWeekday, hour, minute),
        });
        ids.push(id);
        console.log(`[notif] WEEKLY day ${dayIdx} id:`, id);
      } catch (e) { console.warn(`scheduleReminder day ${dayIdx}:`, e); }
    }
  }

  if (ids.length > 0) {
    await AsyncStorage.setItem(`notif:${reminder.id}`, JSON.stringify(ids))
      .catch(() => {});
  }
  return ids;
}

/**
 * Cancels all scheduled notifications associated with a reminder. Reads
 * the IDs from AsyncStorage ('notif:<reminderId>'), cancels each one
 * and removes the key from storage.
 *
 * @param {string|number} reminderId The ID of the reminder whose notifications are cancelled.
 * @returns {Promise<void>}
 */
export async function cancelReminder(reminderId) {
  try {
    const raw = await AsyncStorage.getItem(`notif:${reminderId}`);
    if (!raw) return;
    const ids = JSON.parse(raw);
    for (const id of ids) {
      try { await Notifications.cancelScheduledNotificationAsync(id); }
      catch {}
    }
    await AsyncStorage.removeItem(`notif:${reminderId}`);
  } catch (e) { console.warn('cancelReminder:', e); }
}

/**
 * Reschedules all notifications from scratch. Cancels all existing notifications,
 * removes all 'notif:*' keys from AsyncStorage, then reschedules
 * notifications for each active reminder. Called on login or when the
 * reminder list changes.
 *
 * @param {Object[]} reminders The complete list of user reminders.
 * @returns {Promise<void>}
 */
export async function rescheduleAllReminders(reminders) {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    const keys = await AsyncStorage.getAllKeys();
    const notifKeys = keys.filter(k => k.startsWith('notif:'));
    if (notifKeys.length) await AsyncStorage.multiRemove(notifKeys);

    for (const r of (reminders || [])) {
      if (r.enabled) await scheduleReminder(r);
    }
  } catch (e) { console.warn('rescheduleAllReminders:', e); }
}

/**
 * Returns all currently scheduled notifications and logs them to the console.
 * Useful for debugging.
 *
 * @returns {Promise<Object[]>} Array with currently scheduled notifications.
 */
export async function listScheduled() {
  try {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    console.log('Scheduled:', all.length);
    return all;
  } catch { return []; }
}

/**
 * Sends a test notification with a 5-second delay to verify
 * that local notifications work correctly on the current device.
 *
 * @returns {Promise<string|null>} The scheduled notification ID or null on error.
 */
export async function sendTestNotification() {
  try {
    const trigger = { type: TRIGGER_TYPES.TIME_INTERVAL, seconds: 5 };
    if (Platform.OS === 'android') trigger.channelId = CHANNEL_ID;

    const id = await Notifications.scheduleNotificationAsync({
      content: buildContent('Dacă vezi asta, notificările funcționează!'),
      trigger,
    });
    console.log('[notif] TEST id:', id);
    return id;
  } catch (e) {
    console.error('sendTestNotification:', e);
    return null;
  }
}