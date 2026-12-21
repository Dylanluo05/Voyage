import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { renderAt } from '../test/render';

const auth = vi.hoisted(() => ({ state: { user: null as object | null, loading: false } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.state }));

import ProtectedRoute from './ProtectedRoute';

const tree = (
  <Routes>
    <Route path="/trips" element={<ProtectedRoute><p>secret trips</p></ProtectedRoute>} />
    <Route path="/login" element={<p>login page</p>} />
  </Routes>
);

describe('ProtectedRoute', () => {
  it('shows the page to a signed-in user', () => {
    auth.state = { user: { id: 'u1' }, loading: false };
    renderAt(tree, '/trips');
    expect(screen.getByText('secret trips')).toBeInTheDocument();
  });

  it('sends a signed-out visitor to the login page, without flashing the protected content', () => {
    auth.state = { user: null, loading: false };
    renderAt(tree, '/trips');
    expect(screen.getByText('login page')).toBeInTheDocument();
    expect(screen.queryByText('secret trips')).toBeNull();
  });

  it('waits while it is still checking who the user is, rather than bouncing them to login', () => {
    auth.state = { user: null, loading: true };
    renderAt(tree, '/trips');
    expect(screen.getByText(/Loading/)).toBeInTheDocument();
    expect(screen.queryByText('login page')).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('/trips');
  });
});
