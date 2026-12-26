// @vitest-environment jsdom
/**
 * v0.8.8 - the screensaver clock's font, end to end through apply().
 *
 * Reported after the 0.8.8 build: choosing a clock font changes nothing, and
 * the date under it does not follow either. The CSS reads
 * `var(--screensaver-font)` on both lines and the component is portalled to
 * <body>, so it inherits from <html> — which leaves apply() as the only place
 * the chain can break. This pins what it actually writes.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULTS, settingsService, resolveFontStack, resolveInterfaceFont } from './settingsService';

const root = () => document.documentElement;
const read = (name: string) => root().style.getPropertyValue(name).trim();

describe('the screensaver clock font reaches CSS', () => {
  beforeEach(() => root().removeAttribute('style'));

  it("follows the app's own font for 'match', which is the shipped default", () => {
    // Reported with a screenshot: interface font set to Franklin Gothic, clock
    // still Georgia. 'match' used to mean the *editor* font, so the clock
    // tracked a writing font the user had never touched and there was no way
    // to tell that from it being broken.
    settingsService.apply({
      ...DEFAULTS,
      interfaceFont: 'verdana',
      fontFamily: 'garamond',
      screensaverClockFont: 'match',
    });
    expect(read('--screensaver-font')).toBe(resolveInterfaceFont('verdana'));
  });

  it("still offers the editor font, as an option that says so", () => {
    settingsService.apply({ ...DEFAULTS, fontFamily: 'garamond', screensaverClockFont: 'editor' });
    expect(read('--screensaver-font')).toBe(resolveFontStack('garamond'));
  });

  it("keeps honouring 'interface', which one 0.8.8 build could have written", () => {
    settingsService.apply({
      ...DEFAULTS,
      interfaceFont: 'verdana',
      screensaverClockFont: 'interface',
    });
    expect(read('--screensaver-font')).toBe(resolveInterfaceFont('verdana'));
  });

  it('takes a named font from the list', () => {
    settingsService.apply({ ...DEFAULTS, screensaverClockFont: 'palatino' });
    expect(read('--screensaver-font')).toBe(resolveFontStack('palatino'));
  });

  it('takes a font installed on the machine', () => {
    settingsService.apply({ ...DEFAULTS, screensaverClockFont: 'system:Comic Sans MS' });
    expect(read('--screensaver-font')).toContain('Comic Sans MS');
  });

  it('changes the value when the choice changes', () => {
    // The actual report: it does not change. Two applies, two different fonts.
    settingsService.apply({ ...DEFAULTS, screensaverClockFont: 'palatino' });
    const first = read('--screensaver-font');
    settingsService.apply({ ...DEFAULTS, screensaverClockFont: 'verdana' });
    expect(read('--screensaver-font')).not.toBe(first);
  });
});
