import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ syncStatusBar: vi.fn(async () => undefined) }));
vi.mock('../utils/native', () => native);

import { useTheme } from './useTheme';

beforeEach(() => {
  native.syncStatusBar.mockClear();
  document.documentElement.removeAttribute('data-theme');
});

describe('useTheme', () => {
  it('starts light by default and applies it to the page', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('light');
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  });

  it('starts with the saved choice', () => {
    localStorage.setItem('voyage-theme', 'dark');
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  });

  it('toggles, saves the choice, and updates the page', () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current.toggleTheme());
    expect(result.current.theme).toBe('dark');
    expect(localStorage.getItem('voyage-theme')).toBe('dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    act(() => result.current.toggleTheme());
    expect(result.current.theme).toBe('light');
    expect(localStorage.getItem('voyage-theme')).toBe('light');
  });

  it('keeps the phone\'s status bar readable by following every theme change', () => {
    const { result } = renderHook(() => useTheme());
    expect(native.syncStatusBar).toHaveBeenLastCalledWith('light');
    act(() => result.current.toggleTheme());
    expect(native.syncStatusBar).toHaveBeenLastCalledWith('dark');
    act(() => result.current.toggleTheme());
    expect(native.syncStatusBar).toHaveBeenLastCalledWith('light');
  });
});
