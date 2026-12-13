import { useEffect, useState } from 'react';
import AuthScreen from './components/AuthScreen';
import OwnerPanel from './components/OwnerPanel';
import BusinessShell from './components/BusinessShell';
import { setAuthToken } from './lib/api';
import {
  applyLangToDocument,
  applyThemeToDocument,
  getSavedLang,
  getSavedTheme,
  type LangCode,
  type ThemeMode,
} from './lib/i18n';
import type { AuthUser } from './types';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [lang, setLang] = useState<LangCode>(() => getSavedLang());
  const [theme, setTheme] = useState<ThemeMode>(() => getSavedTheme());

  useEffect(() => {
    applyLangToDocument(lang);
  }, [lang]);

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
  }

  function handleToggleLang() {
    setLang((prev) => (prev === 'en' ? 'ur' : 'en'));
  }

  function handleToggleTheme() {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={setUser}
        lang={lang}
        onToggleLang={handleToggleLang}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />
    );
  }

  if (user.role === 'platform_owner') {
    return (
      <OwnerPanel
        user={user}
        onLogout={handleLogout}
        lang={lang}
        onToggleLang={handleToggleLang}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />
    );
  }

  return (
    <BusinessShell
      user={user}
      onLogout={handleLogout}
      lang={lang}
      onToggleLang={handleToggleLang}
      theme={theme}
      onToggleTheme={handleToggleTheme}
    />
  );
}
