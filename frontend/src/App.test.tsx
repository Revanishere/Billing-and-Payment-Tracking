import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./lib/supabase', () => ({
  isSupabaseUrlValid: false,
  isSupabaseConfigured: false,
  supabase: null,
}));

import App from './App';

describe('App Bootstrap', () => {
  it('renders Supabase setup guidance cleanly when env credentials are not configured', () => {
    render(<App />);
    expect(screen.getByText(/Connect Your Supabase Cloud Database/i)).toBeInTheDocument();
    expect(screen.getByText(/database\/schema_all\.sql/i)).toBeInTheDocument();
  });
});
