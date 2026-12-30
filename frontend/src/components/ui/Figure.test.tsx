import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Figure } from './Figure';

describe('Figure', () => {
  const animate = vi.fn(() => ({ cancel: vi.fn() }));
  beforeEach(() => { Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate }); });
  afterEach(() => { animate.mockClear(); Reflect.deleteProperty(HTMLElement.prototype, 'animate'); vi.unstubAllGlobals(); });

  it('takes its colour from the sign it is written with', () => {
    const { rerender } = render(<Figure>−$2.71B</Figure>);
    expect(screen.getByText('−$2.71B')).toHaveClass('minus');
    rerender(<Figure>+$1.20B</Figure>);
    expect(screen.getByText('+$1.20B')).toHaveClass('plus');
    expect(screen.getByText('+$1.20B')).not.toHaveClass('minus');
    rerender(<Figure>$0</Figure>);
    expect(screen.getByText('$0')).not.toHaveClass('plus');
  });

  it('beats once for each change, and not for the first number or the same one', () => {
    const { rerender } = render(<Figure>—</Figure>);
    rerender(<Figure>7,300</Figure>);
    rerender(<Figure>7,300</Figure>);
    expect(animate).not.toHaveBeenCalled();
    rerender(<Figure>7,310</Figure>);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('keeps still for people who ask for less motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { rerender } = render(<Figure>+1</Figure>);
    rerender(<Figure>+2</Figure>);
    expect(animate).not.toHaveBeenCalled();
  });
});
