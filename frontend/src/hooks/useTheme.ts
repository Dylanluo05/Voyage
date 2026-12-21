import { useEffect, useState } from 'react';
import { syncStatusBar } from '../utils/native';

type Theme = 'light' | 'dark';

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem('voyage-theme') as Theme | null;
    return stored ?? 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('voyage-theme', theme);
    void syncStatusBar(theme);
  }, [theme]);

  function toggleTheme() {
    setTheme(t => (t === 'light' ? 'dark' : 'light'));
  }

  return { theme, toggleTheme };
}
