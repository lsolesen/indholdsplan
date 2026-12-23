/**
 * Firebase-konfiguration for VIH Indholdsplan.
 * Standard: `USE_FIREBASE = false` (kører direkte lokalt i browseren med F2027-data).
 * Skift til `true` og indsæt dine Firebase-nøgler for live Google Workspace (@vih.dk) + Firestore.
 */
export const USE_FIREBASE = false;

export const firebaseConfig = {
  apiKey: "INDSÆT_API_KEY",
  authDomain: "INDSÆT_PROJEKT.firebaseapp.com",
  projectId: "INDSÆT_PROJEKT_ID",
  storageBucket: "INDSÆT_PROJEKT.appspot.com",
  messagingSenderId: "INDSÆT_SENDER_ID",
  appId: "INDSÆT_APP_ID"
};
