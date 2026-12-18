import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import ContractSandboxPage from '../../pages/sandbox/ContractSandboxPage';

const mockWriteText = jest.fn().mockResolvedValue(undefined);

beforeAll(() => {
  Object.assign(navigator, {
    clipboard: { writeText: mockWriteText },
  });
});

beforeEach(() => {
  mockWriteText.mockClear();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ successful: true, hash: 'abc123' }),
  }) as unknown as typeof fetch;
});

describe('ContractSandboxPage', () => {
  it('renders the sandbox and switches methods', () => {
    render(<ContractSandboxPage />);
    expect(screen.getByText(/contract sandbox/i)).toBeInTheDocument();

    const methodSelect = screen.getByLabelText(/method/i);
    fireEvent.change(methodSelect, { target: { value: 'transfer' } });
    expect(methodSelect).toHaveValue('transfer');
  });

  it('validates required arguments before simulation', async () => {
    render(<ContractSandboxPage />);
    const simulateButton = screen.getByRole('button', { name: /simulate/i });
    fireEvent.click(simulateButton);

    await waitFor(() => {
      expect(screen.getByText(/required/i)).toBeInTheDocument();
    });
  });

  it('generates and copies snippets with feedback', async () => {
    render(<ContractSandboxPage />);
    const copyButton = screen.getByRole('button', { name: /copy/i });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(mockWriteText).toHaveBeenCalled();
      expect(screen.getByText(/copied/i)).toBeInTheDocument();
    });
  });

  it('locks out the faucet on Mainnet', () => {
    render(<ContractSandboxPage />);
    const networkSelect = screen.getByLabelText(/network/i);
    fireEvent.change(networkSelect, { target: { value: 'MAINNET' } });

    const faucetButton = screen.getByRole('button', { name: /fund/i });
    expect(faucetButton).toBeDisabled();
  });

  it('renders simulation output', async () => {
    render(<ContractSandboxPage />);
    const simulateButton = screen.getByRole('button', { name: /simulate/i });
    fireEvent.click(simulateButton);

    await waitFor(() => {
      expect(screen.getByText(/simulation/i)).toBeInTheDocument();
    });
  });
});
