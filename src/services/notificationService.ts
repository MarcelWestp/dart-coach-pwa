import { doc, getDoc, addDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../firebase/config';
import type { UserProfile } from '../types/user';
import { sendDirectPushNotification } from './pushNotificationService';

export type NotificationType =
  | 'newOrUpdatedTrainingPlans'
  | 'newOrUpdatedPerformanceTest'
  | 'monthlyExerciseHighscore'
  | 'achievementUnlocked'
  | 'trainingPlanReminder'
  | 'newPlayerRegistration'
  | 'newFeedback'
  | 'confirm1v1Match';

interface SendNotificationParams {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

/**
 * Prüft die NotificationSettings des Users, speichert die In-App-Benachrichtigung
 * und sendet eine Smartphone-Push-Benachrichtigung (FCM) an das Gerät des Nutzers.
 */
export const sendNotificationIfEnabled = async ({
  userId,
  type,
  title,
  message,
  link,
}: SendNotificationParams): Promise<boolean> => {
  try {
    // 1. UserProfile aus Firestore laden
    const userDoc = await getDoc(doc(db, 'users', userId));
    if (!userDoc.exists()) return false;

    const userProfile = userDoc.data() as UserProfile;
    const settings = userProfile.notificationSettings;

    // 2. Prüfung: Sind Benachrichtigungen grundsätzlich oder für den spezifischen Typ erlaubt?
    if (!settings || settings.enabled === false) {
      return false; // Benachrichtigungen global deaktiviert
    }

    // Sonderfälle oder spezifische Typ-Prüfung
    if (
      type !== 'trainingPlanReminder' &&
      type !== 'newPlayerRegistration' &&
      type !== 'newFeedback' &&
      type !== 'confirm1v1Match' &&
      settings[type] === false
    ) {
      return false; // Spezifischer Typ vom User deaktiviert
    }

    if (type === 'trainingPlanReminder' && !settings.trainingPlanReminder) {
      return false; // Erinnerung vor Ablauf deaktiviert
    }

    if (type === 'newPlayerRegistration' && settings.newPlayerRegistration === false) {
      return false; // Benachrichtigungen über neue Spielerregistrierungen deaktiviert
    }

    if (type === 'newFeedback' && settings.newFeedback === false) {
      return false; // Benachrichtigungen über neues Feedback deaktiviert
    }

    if (type === 'confirm1v1Match' && !settings.confirm1v1Match) {
      return false; // 1v1 Match Bestätigungen deaktiviert
    }

    // 3. In-App-Benachrichtigung in Firestore 'notifications'-Collection anlegen
    await addDoc(collection(db, 'notifications'), {
      userId,
      type,
      title,
      message,
      link: link || '',
      read: false,
      createdAt: new Date().toISOString(),
    });

    // 4. Handy-Push-Benachrichtigung an das Gerät senden
    await sendDirectPushNotification({
      targetUserId: userId,
      title,
      body: message,
      link: link || '/',
      rethrow: true,
    });

    return true;
  } catch (error) {
    console.error('[notificationService] Fehler in sendNotificationIfEnabled:', error);
    return false;
  }
};

/**
 * Sendet eine Benachrichtigung an ALLE Benutzer mit der Rolle 'admin'.
 * Verwendet gezieltes Firestore Querying, um Datenmengen und Ladezeiten gering zu halten.
 */
export const notifyAllAdmins = async ({
  type,
  title,
  message,
  link,
}: Omit<SendNotificationParams, 'userId'>): Promise<void> => {
  try {
    const adminQuery = query(
      collection(db, 'users'),
      where('roles', 'array-contains', 'admin')
    );
    const adminSnaps = await getDocs(adminQuery);

    const notificationPromises = adminSnaps.docs.map((docSnap) =>
      sendNotificationIfEnabled({
        userId: docSnap.id,
        type,
        title,
        message,
        link,
      })
    );

    const results = await Promise.allSettled(notificationPromises);
    const failedCount = results.filter((r) => r.status === 'rejected').length;
    if (failedCount > 0) {
      console.warn(
        `[notificationService] ${failedCount} von ${results.length} Admin-Benachrichtigungen fehlgeschlagen.`
      );
    }
  } catch (error) {
    console.error('[notificationService] Fehler in notifyAllAdmins:', error);
  }
};