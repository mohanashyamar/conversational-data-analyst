import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { speechRecognitionSupported, speechSynthesisSupported } from '../voice';
import { VoiceControls } from './VoiceControls';

describe('voice fallback', () => {
  it('hides live mic controls when speech APIs are unsupported', () => {
    expect(speechRecognitionSupported()).toBe(false);
    expect(speechSynthesisSupported()).toBe(false);
    render(
      <VoiceControls
        draft=""
        onDraft={() => undefined}
        onAutoSend={() => undefined}
        spokenText={null}
      />,
    );
    expect(screen.getByLabelText('Voice input is not supported in this browser')).toBeDisabled();
    expect(screen.getByTitle('Voice input is not supported in this browser')).toBeInTheDocument();
    expect(screen.getByText('Read aloud unavailable')).toBeInTheDocument();
  });
});
