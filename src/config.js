// Paste the values from Firebase console > Project settings > General > Your apps > Web app.
// These are not secret: every Firebase web app ships them to the browser.
export const firebaseConfig = {
  apiKey: "AIzaSyD7UA0lhbmiIG4gJMXej985G1i5UQqOGwY",
  authDomain: "to-do-list-dfd06.web.app",   // use <project-id>.web.app so sign-in works in the installed app
  projectId: "to-do-list-dfd06",
  storageBucket: "to-do-list-dfd06.firebasestorage.app",
  messagingSenderId: "265370816254",
  appId: "1:265370816254:web:d2e5de53fba36215725faf"
};

// Firebase console > Project settings > Cloud Messaging > Web Push certificates > Key pair.
export const vapidKey = "BLpHhDEdMrW1l8oOB_2O0L_OPMVWZfeTdKiIeubvMAO-hi1VTASCVhX7L8QGqmtV7aHMlBVngLHPDPVsd8jBaKg";
