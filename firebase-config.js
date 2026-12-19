import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { initializeFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDSqLPBMV4k2wWWvqadgHSeZ60AtwQw3Ig",
  authDomain: "gdc-stranger.firebaseapp.com",
  projectId: "gdc-stranger",
  storageBucket: "gdc-stranger.firebasestorage.app",
  messagingSenderId: "549195846653",
  appId: "1:549195846653:web:838be863acbb41e36dff94",
  measurementId: "G-M6VF1S4P1F"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

export const db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
