import { createContext, useContext, useState, useEffect } from "react";
import { auth, db, googleProvider } from "../services/firebase";
import { doc, setDoc } from "firebase/firestore";
import {
  onAuthStateChanged,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  signOut,
} from "firebase/auth";

// Admin sifatida tan olinadigan email manzillar ro'yxati.
// MUHIM: bu faqat "Admin Panel" havolasini ko'rsatish/yo'naltirish uchun ishlatiladi.
// Haqiqiy himoya Firestore xavfsizlik qoidalarida (firestore.rules) bo'lishi shart —
// chunki bu fayl brauzerga yuboriladi va uni hamma o'qiy oladi.
const ADMIN_EMAILS = (import.meta.env.VITE_ADMIN_EMAILS || "admin@testapp.uz")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

const buildProfile = (user) => {
  if (!user) return null;
  const email = (user.email || "").toLowerCase();
  const isAdminUser = !user.isAnonymous && ADMIN_EMAILS.includes(email);
  const displayName = user.displayName || (email ? email.split("@")[0] : "Foydalanuvchi");
  return {
    uid: user.uid,
    email: user.email || null,
    username: displayName,
    firstName: displayName,
    lastName: "",
    avatar:
      user.photoURL ||
      `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(user.uid)}`,
    provider: isAdminUser ? "admin" : user.isAnonymous ? "nickname" : user.providerId === "google.com" ? "google" : "email",
    isAdmin: isAdminUser,
  };
};

export const AuthProvider = ({ children }) => {
  const [currentUser, setCurrentUser] = useState(null);
  const [userProfile, setUserProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  // Firebase Auth holatini kuzatish — sahifa yangilanganda ham sessiya saqlanadi.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        const profile = buildProfile(user);
        setCurrentUser(profile);
        setUserProfile(profile);

        // Firestore'da profil nusxasini saqlash (ixtiyoriy, xatolik bo'lsa ham davom etadi)
        try {
          await setDoc(doc(db, "users", user.uid), profile, { merge: true });
        } catch (err) {
          console.warn("Firestore profil saqlash ogohlantirishi:", err);
        }
      } else {
        setCurrentUser(null);
        setUserProfile(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Google orqali kirish (Firebase Auth popup)
  const signInWithGoogle = async () => {
    const result = await signInWithPopup(auth, googleProvider);
    return { user: buildProfile(result.user) };
  };

  // Oddiy foydalanuvchi: faqat Nickname kiritib, anonim (ammo haqiqiy) Firebase hisobi bilan kiradi.
  // Parol talab qilinmaydi — chunki oldingi "umumiy parol" hech qanday real himoya bermas edi
  // (u ham kodga ochiq yozilgan edi). Test natijalari baribir har bir foydalanuvchining
  // o'z Firebase UID'siga bog'lanadi.
  const loginUserWithNickname = async ({ nickname }) => {
    const cleanNickname = (nickname || "").trim();
    if (!cleanNickname) {
      throw new Error("Iltimos, o'zingiz uchun Nickname (Ism yoki Taxallus) kiriting!");
    }

    const cred = await signInAnonymously(auth);
    await updateProfile(cred.user, {
      displayName: cleanNickname,
      photoURL: `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(cleanNickname)}`,
    });

    const profile = buildProfile({ ...cred.user, displayName: cleanNickname });
    setCurrentUser(profile);
    setUserProfile(profile);
    try {
      await setDoc(doc(db, "users", cred.user.uid), profile, { merge: true });
    } catch (err) {
      console.warn("Firestore profil saqlash ogohlantirishi:", err);
    }
    return { user: profile };
  };

  // Admin: haqiqiy Firebase Auth email/parol bilan kiradi.
  // Admin hisobini Firebase Console (Authentication > Users) orqali o'zingiz yarating —
  // parol hech qayerda kodga yozilmaydi.
  const loginAdmin = async ({ email, password }) => {
    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanPassword = (password || "").trim();

    if (!cleanEmail || !cleanPassword) {
      throw new Error("Admin email va parolini kiriting!");
    }

    const cred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);

    if (!ADMIN_EMAILS.includes(cleanEmail)) {
      await signOut(auth);
      throw new Error("Bu hisob admin sifatida ro'yxatdan o'tmagan!");
    }

    const profile = buildProfile(cred.user);
    return { user: profile };
  };

  // Email/parol bilan ro'yxatdan o'tish (ixtiyoriy, kelajakda kerak bo'lsa)
  const registerWithCredentials = async ({ name, email, password }) => {
    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanName = (name || "").trim();

    if (!cleanEmail || !cleanName || !password) {
      throw new Error("Barcha maydonlarni to'ldiring!");
    }
    if (password.length < 6) {
      throw new Error("Parol kamida 6 ta belgidan iborat bo'lishi kerak!");
    }

    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    await updateProfile(cred.user, { displayName: cleanName });
    const profile = buildProfile({ ...cred.user, displayName: cleanName });
    try {
      await setDoc(doc(db, "users", cred.user.uid), profile, { merge: true });
    } catch (err) {
      console.warn("Firestore profil saqlash ogohlantirishi:", err);
    }
    return { user: profile };
  };

  const loginWithCredentials = async ({ email, password }) => {
    const cleanEmail = (email || "").trim().toLowerCase();
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, (password || "").trim());
    return { user: buildProfile(cred.user) };
  };

  // Profilni yangilash (Ism, familiya va h.k.)
  const updateUserProfile = async (newData) => {
    if (!auth.currentUser) return;
    const nextDisplayName = newData.username
      ? newData.username
      : newData.firstName
      ? `${newData.firstName} ${newData.lastName || ""}`.trim()
      : auth.currentUser.displayName;

    await updateProfile(auth.currentUser, {
      displayName: nextDisplayName,
      photoURL: newData.avatar || auth.currentUser.photoURL,
    });

    const profile = buildProfile(auth.currentUser);
    setCurrentUser(profile);
    setUserProfile(profile);
    try {
      await setDoc(doc(db, "users", auth.currentUser.uid), profile, { merge: true });
    } catch (err) {
      console.warn("Firestore profil saqlash ogohlantirishi:", err);
    }
  };

  // Chiqish
  const logout = async () => {
    await signOut(auth);
    setCurrentUser(null);
    setUserProfile(null);
  };

  // Admin huquqini qat'iy tekshirish
  const isAdmin = () => {
    return currentUser?.provider === "admin" && currentUser?.isAdmin === true;
  };

  const value = {
    currentUser,
    userProfile,
    signInWithGoogle,
    registerWithCredentials,
    loginWithCredentials,
    loginUserWithNickname,
    loginAdmin,
    updateUserProfile,
    logout,
    isAdmin,
    loading,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
