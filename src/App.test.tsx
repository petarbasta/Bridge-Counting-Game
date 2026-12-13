import React from 'react';
import { render, screen } from '@testing-library/react';
import App from './App';

test('shows the title and the Play button', () => {
  render(<App />);
  expect(screen.getByText(/Counting Game/i)).toBeInTheDocument();
  expect(screen.getByText(/Play/)).toBeInTheDocument();
});
