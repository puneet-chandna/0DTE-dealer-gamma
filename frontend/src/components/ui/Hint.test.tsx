import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLOSSARY } from '@/lib/glossary';
import { Hint, HintOver } from './Hint';

const card = () => screen.queryByRole('tooltip');
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const mouse = { pointerType: 'mouse' };

describe('Hint', () => {
  // Later than any card the tests before it opened, so none of them counts as moving along a row.
  let later = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.advanceTimersByTime(later += 60_000);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('explains a name after the pointer rests on it, and stays while the pointer reads the card', () => {
    render(<Hint about={GLOSSARY.zeroGamma} now="It is 20 points above the price.">Zero gamma</Hint>);
    const name = screen.getByRole('button', { name: 'Zero gamma' });
    fireEvent.pointerEnter(name, mouse);
    wait(100);
    expect(card()).not.toBeInTheDocument();
    wait(100);
    expect(card()).toHaveTextContent('The price where dealers change sides.');
    expect(card()).toHaveTextContent('It is 20 points above the price.');
    expect(name).toHaveAccessibleDescription(/change sides/);
    fireEvent.pointerLeave(name, mouse);
    fireEvent.pointerEnter(card()!, mouse);
    wait(1000);
    expect(card()).toBeInTheDocument();
    fireEvent.pointerLeave(card()!, mouse);
    wait(200);
    expect(card()).not.toBeInTheDocument();
  });

  it('opens and closes on a tap, and closes on Escape or a press elsewhere', () => {
    render(<Hint about={GLOSSARY.netGex}>Net GEX</Hint>);
    const name = screen.getByRole('button');
    fireEvent.pointerEnter(name, { pointerType: 'touch' });
    wait(2000);
    expect(card()).not.toBeInTheDocument();
    for (const close of [() => fireEvent.click(name), () => fireEvent.keyDown(document, { key: 'Escape' }), () => fireEvent.pointerDown(document.body)]) {
      fireEvent.click(name);
      expect(card()).toBeInTheDocument();
      close();
      expect(card()).not.toBeInTheDocument();
    }
  });

  it('lets a control do its job, and explains it only when the pointer rests there', () => {
    const press = vi.fn();
    render(<HintOver about={GLOSSARY.demoData}><button type="button" onClick={press}>Demo data</button></HintOver>);
    const control = screen.getByRole('button', { name: 'Demo data' });
    fireEvent.pointerEnter(control.parentElement!, mouse);
    wait(300);
    expect(card()).not.toBeInTheDocument();
    wait(300);
    expect(card()).toHaveTextContent('Nothing shown is live.');
    fireEvent.pointerDown(control);
    fireEvent.click(control);
    expect(press).toHaveBeenCalledOnce();
    expect(card()).not.toBeInTheDocument();
  });

  it('stays closed after Escape, even when the pointer had just moved onto the card', () => {
    render(<Hint about={GLOSSARY.netGex}>Net GEX</Hint>);
    fireEvent.click(screen.getByRole('button'));
    fireEvent.pointerEnter(card()!, mouse);
    fireEvent.keyDown(document, { key: 'Escape' });
    wait(1000);
    expect(card()).not.toBeInTheDocument();
  });

  it('explains a control to somebody who gets to it with the keyboard', () => {
    render(<HintOver about={GLOSSARY.demoData}><button type="button">Demo data</button></HintOver>);
    const control = screen.getByRole('button', { name: 'Demo data' });
    vi.spyOn(control, 'matches').mockImplementation((selector) => selector === ':focus-visible');
    fireEvent.focus(control);
    wait(600);
    expect(control).toHaveAccessibleDescription(/Nothing shown is live/);
    fireEvent.blur(control);
    wait(0);
    expect(card()).not.toBeInTheDocument();
    expect(control).not.toHaveAttribute('aria-describedby');
  });

  it('has something plain to say about every name', () => {
    for (const { title, plain } of Object.values(GLOSSARY)) {
      expect(title).toBeTruthy();
      expect(plain).toMatch(/\.$/);
    }
  });
});
