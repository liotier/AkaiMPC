// Import from modules
import {
    keys,
    modes,
    progressions,
    getKeyOffset,
    getChordSuffix,
    classifyProgressionChord,
    chordRoleKey,
    degreePhraseKey,
    MATCHER_QUALITY_TYPES,
    getInversionNotation,
    findProgressionCategory,
    findModeCategory,
    detectCadence
} from './modules/musicTheory.js';

import {
    generateVariants,
    compatibleKeysAndModes,
    tonicPad,
    VARIANT_STYLES
} from './modules/generation.js';

import {
    buildMpcDisplayName,
    buildExportFileName
} from './modules/mpcNaming.js';

import {
    getGuitarChord
} from './modules/guitarChords.js';

import {
    saveToLocalStorage,
    updateURL,
    loadPreferences,
    applyPreferences,
    selectProgressionOption
} from './modules/storage.js';

import {
    generateKeyboardSVG,
    generateGuitarSVG,
    generateStaffSVG
} from './modules/rendering.js';

import {
    generateMIDIFile,
    downloadMIDIFile,
    downloadAllMIDIFiles
} from './modules/midiExport.js';

import {
    TIMING,
    MESSAGES,
    LIMITS,
    hasTouchCapability,
    hasHoverCapability,
    isLikelyTablet
} from './modules/constants.js';

import {
    initAudioContext,
    setMidiOutput,
    startChord,
    stopChord,
    playChord,
    playNotesSequentially,
    stopAllNotes,
    getSequentialDuration
} from './modules/audio.js';

import { i18n } from './modules/i18n.js';

// State variables
let selectedKey = 'C';
let selectedMode = 'Major';
let selectedProgression = 'I—V—vi—IV';
// The genre the progression was chosen under. A value can be listed under
// several genres, each with its own palette and MPC heading, so the value
// alone does not identify a template (docs/improvements/01-template-identity.md).
let selectedCategory = findProgressionCategory(selectedProgression);
let progressionName = '';
let variants = [];
let chordRequirements = [];
let compatibleSelections = []; // { key, mode } pairs that hold every entered chord
let currentContext = 'mpc'; // Current view context: 'mpc', 'keyboard', 'guitar', or 'staff'
let isLeftHanded = false;
let hasGeneratedOnce = false; // Track if user has generated at least once
let generationMode = 'template'; // 'template' or 'scale'

// Device capability detection (cached at startup)
const hasTouch = hasTouchCapability();
const hasHover = hasHoverCapability();
const isTablet = isLikelyTablet();

// Tablet interaction state
let voiceLeadingLocked = null; // Track locked voice leading visualization on tablets
let activeTooltip = null; // Track active tooltip on tablets

/**
 * Escape text destined for an innerHTML template.
 * The progression name is a free-text field and the key/mode/progression can
 * arrive from a shared link, so nothing that reaches the card markup is trusted.
 *
 * @param {*} value - Value to escape
 * @returns {string} HTML- and attribute-safe text
 */
function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

/**
 * Make a string safe to use as a download file name. The progression name is
 * user-editable, so strip path separators and characters that break downloads
 * on Windows, macOS and Linux alike.
 *
 * @param {string} name - Proposed file name
 * @returns {string} Sanitised file name
 */
function sanitizeFileName(name) {
    const cleaned = String(name ?? '')
        // eslint-disable-next-line no-control-regex -- control characters are stripped from file names on purpose
        .replaceAll(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
        .replace(/^\.+/, '')
        .trim();
    return cleaned.slice(0, 120) || 'progression';
}

// Show user notification (toast message)
function showNotification(message, type = 'info') {
    // Create or get notification element
    let notification = document.getElementById('appNotification');
    if (!notification) {
        notification = document.createElement('div');
        notification.id = 'appNotification';
        notification.className = 'notification';
        document.body.appendChild(notification);
    }

    // Set message and type
    notification.textContent = message;
    notification.className = `notification notification-${type} visible`;

    // Auto-hide after 3 seconds
    setTimeout(() => {
        notification.classList.remove('visible');
    }, 3000);
}

/**
 * Analyze voice leading between two chords
 * @param {Array} notes1 - First chord notes (MIDI numbers)
 * @param {Array} notes2 - Second chord notes (MIDI numbers)
 * @returns {Object} Voice leading analysis
 */
function analyzeVoiceLeading(notes1, notes2) {
    if (!notes1 || !notes2) return null;

    // Convert to pitch classes (0-11) for common tone analysis
    const pc1 = notes1.map(n => n % 12);
    const pc2 = notes2.map(n => n % 12);

    // Find common tones (pitch classes that appear in both chords)
    const commonTones = pc1.filter(pc => pc2.includes(pc));

    // Analyze voice movement
    const movements = [];
    for (let i = 0; i < Math.min(notes1.length, notes2.length); i++) {
        const interval = Math.abs(notes2[i] - notes1[i]);
        if (interval === 0) {
            movements.push('common tone');
        } else if (interval <= 2) {
            movements.push('step motion');
        } else if (interval <= 4) {
            movements.push('skip');
        } else {
            movements.push('leap');
        }
    }

    const stepMotion = movements.filter(m => m === 'step motion').length;
    const commonToneCount = commonTones.length;

    return {
        commonTones: commonToneCount,
        stepMotion: stepMotion,
        smoothness: commonToneCount + stepMotion // Higher = smoother voice leading
    };
}

// The sign shown before a cadence's name, by detectCadence() key
const CADENCE_EMOJI = {
    authentic: '🎯',
    authenticMinor: '🎯',
    plagal: '🙏',
    deceptive: '😮',
    half: '⏸️',
    backdoor: '🚪',
    picardy: '✨'
};

/**
 * The cadence badge of a card. Progression Palette Mode only: a scale is not a
 * progression and ends on nothing.
 * @param {Object} variant - The card's variant, for its template's tonality
 * @returns {string} HTML, empty when there is no cadence to name
 */
function cadenceBadge(variant) {
    if (generationMode === 'scale') return '';
    const cadence = detectCadence(selectedProgression, variant.tonality);
    if (!cadence) return '';
    return `<span class="cadence" data-tooltip="${escapeHtml(i18n.t(`cadences.${cadence}.tooltip`))}">${CADENCE_EMOJI[cadence]} ${escapeHtml(i18n.t(`cadences.${cadence}.name`))}</span>`;
}

// Trigger sparkle animation on Generate button
function triggerSparkle() {
    const btn = document.getElementById('generateBtn');
    if (btn) {
        btn.classList.add('sparkle');
        setTimeout(() => btn.classList.remove('sparkle'), TIMING.SPARKLE_DURATION);
    }
}

// Keep the current choices for the next visit
function savePreferences() {
    saveToLocalStorage(selectedKey, selectedMode, selectedProgression, isLeftHanded, currentContext, generationMode, selectedCategory);
}

// The same, and in the address bar, whose link shows this grid to anyone
function saveSelection() {
    savePreferences();
    updateURL(selectedKey, selectedMode, selectedProgression, isLeftHanded, selectedCategory, generationMode);
}

// The grids follow the choices once there are grids
function regenerateIfGenerated() {
    if (!hasGeneratedOnce) return;
    triggerSparkle();
    generateProgressions();
}

// Context switching
function switchContext(context) {
    currentContext = context;
    document.body.setAttribute('data-context', context);

    // Update active tab
    document.querySelectorAll('.context-tab').forEach(tab => {
        tab.classList.remove('active');
        if (tab.getAttribute('data-context') === context) {
            tab.classList.add('active');
        }
    });

    // Update button label. Uses i18n keys - the previous hardcoded English
    // here silently overwrote the translated label on every context switch.
    const downloadBtn = document.getElementById('downloadAllBtn');
    if (downloadBtn) {
        const labelKey = context === 'mpc' ? 'buttons.downloadAllProgression'
                       : context === 'midi' ? 'buttons.downloadAllMidi'
                       : 'buttons.printAll';
        downloadBtn.textContent = i18n.t(labelKey);
        downloadBtn.removeAttribute('data-i18n');
    }

    // Show/hide left-handed toggle for guitar context
    const leftHandedToggle = document.getElementById('leftHandedToggle');
    if (leftHandedToggle) {
        if (context === 'guitar') {
            leftHandedToggle.style.display = 'flex';
        } else {
            leftHandedToggle.style.display = 'none';
        }
    }

    // Show the bulk catalogue link matching the active tab - .progression
    // pack under MPC Pads, MIDI pack under MIDI, the whole section hidden
    // under Keyboard, Guitar and Staff. This is the only script this feature
    // needs: the links are static, pointing at the CI-built pack rather than
    // generating anything (see docs/mpc-export-specification.md D8).
    const bulkExport = document.getElementById('bulkExport');
    if (bulkExport) {
        bulkExport.classList.toggle('hidden', context !== 'mpc' && context !== 'midi');
        bulkExport.querySelectorAll('[data-context]').forEach(link => {
            link.classList.toggle('hidden', link.getAttribute('data-context') !== context);
        });
    }

    labelDownloadButtons();

    // Save context preference
    savePreferences();
}

// Generation mode switching (Progression Palette Mode vs Scale Mode)
function switchGenerationMode(mode, skipSave = false) {
    generationMode = mode;
    const modeSelect = document.getElementById('modeSelect');
    const progressionSelect = document.getElementById('progressionSelect');
    const progressionNameInput = document.getElementById('progressionName');
    const progressionNameLabel = document.getElementById('progressionNameLabel');
    const paletteModeContainer = document.getElementById('paletteModeContainer');
    const scaleModeContainer = document.getElementById('scaleModeContainer');

    if (mode === 'template') {
        // Progression Palette Mode: Progression is active, Mode is disabled
        progressionSelect.disabled = false;
        progressionSelect.style.cursor = '';
        progressionNameInput.disabled = false;

        modeSelect.disabled = true;
        modeSelect.style.cursor = 'not-allowed';

        // Toggle container active states
        paletteModeContainer.classList.add('active');
        scaleModeContainer.classList.remove('active');

        // Update label
        if (progressionNameLabel) {
            progressionNameLabel.textContent = i18n.t('controls.labels.name');
        }
    } else {
        // Scale Mode: Mode is active, Progression is disabled
        modeSelect.disabled = false;
        modeSelect.style.cursor = '';

        progressionSelect.disabled = true;
        progressionSelect.style.cursor = 'not-allowed';
        progressionNameInput.disabled = true;

        // Toggle container active states
        paletteModeContainer.classList.remove('active');
        scaleModeContainer.classList.add('active');

        // Update label
        if (progressionNameLabel) {
            progressionNameLabel.textContent = i18n.t('controls.labels.outputName');
        }
    }

    // Update progression name to reflect new mode
    updateProgressionName();

    // Re-generate if user has generated at least once
    regenerateIfGenerated();

    // Save generation mode preference (unless during initialization)
    if (!skipSave) {
        saveSelection();
    }
}

// Print all progressions (for keyboard/guitar contexts)
function printAllProgressions() {
    globalThis.print();
}

// WebMIDI initialization (Firefox 108+, Chrome, Edge)
async function initMIDI() {
    try {
        // Check if WebMIDI.js loaded
        if (typeof WebMidi === 'undefined') {
            console.log('WebMIDI.js not loaded');
            return;
        }

        await WebMidi.enable();
        console.log('WebMIDI enabled successfully');

        const midiSelector = document.getElementById('midiSelector');
        const midiOutputSelect = document.getElementById('midiOutputSelect');

        // Show MIDI selector if outputs are available
        if (WebMidi.outputs.length > 0) {
            midiSelector.style.display = 'flex';

            // Populate MIDI output devices
            WebMidi.outputs.forEach(output => {
                const option = document.createElement('option');
                option.value = output.id;
                option.textContent = output.name;
                midiOutputSelect.appendChild(option);
            });

            console.log(`Found ${WebMidi.outputs.length} MIDI output(s)`);
            // Default remains "Browser beep" (MIDI output = null)
            console.log('Default audio output: Browser beep');
        } else {
            console.log('No MIDI outputs available');
        }

        // Handle device selection
        midiOutputSelect.addEventListener('change', function() {
            if (this.value === '') {
                setMidiOutput(null);
                console.log('Using browser beep');
            } else {
                const output = WebMidi.getOutputById(this.value);
                setMidiOutput(output);
                console.log('Selected MIDI output:', output.name);
            }
        });

    } catch (error) {
        console.log('WebMIDI not available:', error.message);
    }
}

// Chord Matcher Functions
function toggleChordMatcher() {
    const matcher = document.getElementById('chordMatcher');
    const expanded = matcher.classList.toggle('expanded');
    document.getElementById('chordMatcherToggle').setAttribute('aria-expanded', String(expanded));
}

function addChordRequirement() {
    const noteSelect = document.getElementById('chordNote');
    const qualitySelect = document.getElementById('chordQuality');

    // Validate inputs
    if (!noteSelect || !qualitySelect) {
        console.error(MESSAGES.ERRORS.DOM_ELEMENT_NOT_FOUND);
        return;
    }

    if (!noteSelect.value || !qualitySelect.value) {
        showNotification(i18n.t('messages.selectNoteAndQuality'), 'warning');
        return;
    }

    // Check maximum limit
    if (chordRequirements.length >= LIMITS.MAX_CHORD_REQUIREMENTS) {
        showNotification(i18n.t('messages.maxChords', { max: LIMITS.MAX_CHORD_REQUIREMENTS }), 'warning');
        return;
    }

    const chordType = MATCHER_QUALITY_TYPES[qualitySelect.value];
    if (!chordType) {
        showNotification(i18n.t('messages.selectNoteAndQuality'), 'warning');
        return;
    }

    const chord = {
        note: noteSelect.value,
        quality: qualitySelect.value,
        display: noteSelect.value + getChordSuffix(chordType)
    };

    // Check if chord already exists
    if (chordRequirements.find(c => c.display === chord.display)) {
        showNotification(i18n.t('messages.chordAlreadyAdded'), 'warning');
        // Reset selectors even if duplicate
        noteSelect.value = '';
        qualitySelect.value = '';
        return;
    }

    // Add chord
    chordRequirements.push(chord);
    chordRequirementsChanged();

    // Reset selectors
    noteSelect.value = '';
    qualitySelect.value = '';

    // Success feedback
    showNotification(i18n.t('messages.chordAdded', { chord: chord.display }), 'info');
}

function removeChordRequirement(index) {
    chordRequirements.splice(index, 1);
    chordRequirementsChanged();
    // The button that was pressed is gone: the focus goes to its neighbour
    const buttons = document.querySelectorAll('.chord-tag button');
    (buttons[Math.min(index, buttons.length - 1)] || document.getElementById('addChordBtn')).focus();
}

function clearChordRequirements() {
    chordRequirements = [];
    chordRequirementsChanged();
}

// The entered chords changed: the list, the suggestions, the menus and the
// grids follow
function chordRequirementsChanged() {
    renderChordRequirements();
    // The matching itself is in generation.js (Ouarpeggiator copies it)
    compatibleSelections = chordRequirements.length ? compatibleKeysAndModes(chordRequirements) : [];
    if (keepSelectionCompatible()) saveSelection();
    refreshMatcherResults();
    regenerateIfGenerated();
}

// Expose state variables for debugging (read-only via getters)
Object.defineProperty(globalThis, 'selectedKey', { get: () => selectedKey });
Object.defineProperty(globalThis, 'selectedMode', { get: () => selectedMode });
Object.defineProperty(globalThis, 'selectedProgression', { get: () => selectedProgression });
Object.defineProperty(globalThis, 'selectedCategory', { get: () => selectedCategory });

function renderChordRequirements() {
    const container = document.getElementById('selectedChords');

    if (chordRequirements.length === 0) {
        const none = document.createElement('span');
        none.className = 'no-chords';
        none.textContent = i18n.t('chordMatcher.noChordsSelected');
        container.replaceChildren(none);
        return;
    }

    container.replaceChildren(...chordRequirements.map((chord, index) => {
        const tag = document.createElement('div');
        tag.className = 'chord-tag';
        tag.append(chord.display);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.setAttribute('aria-label', i18n.t('chordMatcher.removeChord', { chord: chord.display }));
        remove.addEventListener('click', () => removeChordRequirement(index));
        tag.append(remove);
        return tag;
    }));
}

/**
 * Move the selected key and mode to a pair that holds every entered chord,
 * when there is one and they are not: the key is kept if any mode suits it.
 * Key and mode are only compatible together: C and Lydian may each be on the
 * list, C Lydian not.
 * @returns {boolean} True if the key or the mode changed
 */
function keepSelectionCompatible() {
    if (compatibleSelections.length === 0) return false;
    if (compatibleSelections.some(({ key, mode }) => key === selectedKey && mode === selectedMode)) return false;
    const pair = compatibleSelections.find(({ key }) => key === selectedKey) || compatibleSelections[0];
    selectKeyAndMode(pair.key, pair.mode);
    return true;
}

function selectKeyAndMode(key, mode) {
    selectedKey = key;
    selectedMode = mode;
    document.getElementById('keySelect').value = key;
    document.getElementById('modeSelect').value = mode;
    updateProgressionName();
}

// Suggestions and menus, after a change of the entered chords, the key, the
// mode, the generation mode or the language
function refreshMatcherResults() {
    renderSuggestions();
    filterKeyModeDropdowns();
}

// The keys and modes that hold every entered chord, one line per key, each mode
// a button that selects that key and mode
function renderSuggestions() {
    document.getElementById('keyModeSuggestions').style.display = chordRequirements.length ? 'block' : 'none';
    const listDiv = document.getElementById('suggestionList');

    if (compatibleSelections.length === 0) {
        const none = document.createElement('div');
        none.className = 'suggestion-item incompatible';
        none.textContent = i18n.t('messages.noCompatibleKeysFound');
        listDiv.replaceChildren(none);
        return;
    }

    const modesByKey = new Map();
    compatibleSelections.forEach(({ key, mode }) => {
        if (!modesByKey.has(key)) modesByKey.set(key, []);
        modesByKey.get(key).push(mode);
    });

    listDiv.replaceChildren(...[...modesByKey].map(([key, modeList]) => {
        const row = document.createElement('div');
        row.className = 'suggestion-group';
        const label = document.createElement('strong');
        label.textContent = `${key}:`;
        row.append(label);
        modeList.forEach(mode => {
            const name = getModeName(mode);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'suggestion-item compatible';
            button.textContent = name;
            button.setAttribute('aria-label', `${key} ${name}`);
            const current = key === selectedKey && mode === selectedMode;
            button.classList.toggle('current', current);
            button.setAttribute('aria-pressed', String(current));
            button.addEventListener('click', () => applySuggestion(key, mode));
            row.append(button);
        });
        return row;
    }));
}

function applySuggestion(key, mode) {
    selectKeyAndMode(key, mode);
    saveSelection();
    refreshMatcherResults();
    // The list was rebuilt: give the focus back to the button that was pressed
    document.querySelector('.suggestion-item.current')?.focus();
    regenerateIfGenerated();
}

/**
 * Offer in the menus only what the entered chords allow: the keys in which some
 * mode holds them all, and the modes that do in the selected key. When nothing
 * holds them all, the menus offer everything: Progression Palette Mode places
 * the entered chords in any key.
 */
function filterKeyModeDropdowns() {
    const keySelect = document.getElementById('keySelect');
    const modeSelect = document.getElementById('modeSelect');
    const offer = (select, isOffered) => Array.from(select.options).forEach(option => {
        option.disabled = compatibleSelections.length > 0 && !isOffered(option.value);
        option.style.color = option.disabled ? 'var(--muted)' : '';
    });

    offer(keySelect, value => compatibleSelections.some(({ key }) => key === value));
    offer(modeSelect, value => compatibleSelections.some(({ key, mode }) => key === selectedKey && mode === value));
}

// Dynamic Row 4 Analysis Functions
/**
 * The analysis line under a variant's title: what its progression chords are.
 * Each is classified by classifyProgressionChord() in musicTheory.js
 * (docs/improvements/14-pad-descriptions-and-analysis.md D1); the line names
 * every class present, and "Extended Harmony" for any seventh.
 *
 * @param {Object[]} pads - The variant's pads
 * @param {string} [tonality] - The template's, 'major' or 'minor'
 * @param {number} tonicPitchClass - The key's tonic, 0-11
 * @returns {string} The line, or '' when no pad is a progression chord
 */
function analyzeProgression(pads, tonality, tonicPitchClass) {
    const progressionPads = pads.filter(p => p.isProgressionChord);
    if (progressionPads.length === 0) return '';

    const classes = new Set(progressionPads.map(p => classifyProgressionChord(p, tonality, tonicPitchClass)));
    const has7ths = progressionPads.some(p => p.quality && p.quality.includes('7'));

    const characteristics = [];
    if (classes.has('borrowed')) characteristics.push(i18n.t('analysis.modalInterchange'));
    if (classes.has('applied')) characteristics.push(i18n.t('analysis.secondaryDominants'));
    if (has7ths) characteristics.push(i18n.t('analysis.extendedHarmony'));
    if (classes.has('chromatic')) characteristics.push(i18n.t('analysis.chromatic'));

    if (characteristics.length === 0) {
        return i18n.t('analysis.diatonic');
    }
    return characteristics.join(' • ');
}

// Tooltip functions
/**
 * Explain what a chord does in the progression. The lookup order is
 * chordRoleKey()'s, in musicTheory.js, so the audit can check it without a
 * browser (docs/improvements/14-pad-descriptions-and-analysis.md §4.2).
 *
 * @param {string} romanNumeral - e.g. 'viiø7', '♭VII', 'V7/V'
 * @param {string} chordType - Chord type key, e.g. 'm7b5'
 * @param {string} [tonality] - The template's, 'major' or 'minor'; nothing in Scale Mode
 * @returns {string} Description
 */
function getChordTooltip(romanNumeral, chordType, tonality) {
    return i18n.t(chordRoleKey(romanNumeral, chordType, tonality, key => i18n.has(key)));
}

/**
 * The chord in plain words, "Major triad on the flattened seventh degree"
 * (docs/improvements/17-scale-mode-numerals-and-descriptions.md D6): its type's
 * name and its degree's phrase, or '' when either is missing.
 *
 * @param {string} chordType - Chord type key
 * @param {string} degreeKey - The pad's data-degree: '1', 'b7', '#4'
 * @returns {string}
 */
function getChordPhrase(chordType, degreeKey) {
    const name = `chordTypeNames.${chordType}`;
    const degree = `degreePhrases.${degreeKey}`;
    if (!chordType || !degreeKey || !i18n.has(name) || !i18n.has(degree)) return '';
    return `${i18n.t(name)} ${i18n.t(degree)}`;
}

/**
 * What a pad's tooltip says: the phrase, then the description on a second line.
 * The Keyboard view prints the description on the card, so its tooltip is the
 * phrase alone (spec 17 D6, D7).
 *
 * @param {HTMLElement} pad - A .chord-pad element
 * @returns {string}
 */
function getPadTooltipText(pad) {
    const phrase = getChordPhrase(pad.dataset.chordType, pad.dataset.degree);
    if (currentContext === 'keyboard') return phrase;
    const roleKey = chordRoleKey(pad.dataset.roman, pad.dataset.chordType, pad.dataset.tonality, key => i18n.has(key));
    let description = i18n.t(roleKey) || 'Chord';
    // A description of what the chord is, its type's or its family's, opens with
    // the chord's name, which the phrase above has just given: keep what follows
    if (phrase && TYPE_OR_FAMILY_ROLE.test(roleKey)) description = withoutLeadingName(description);
    return phrase ? `${phrase}\n${description}` : description;
}

// The description keys that name the chord rather than its function
const TYPE_OR_FAMILY_ROLE = /^chordRoles\.(types\..+|sus|add9|6|extended)$/;

/**
 * 'Major triad - bright and stable, the most common chord.' becomes 'Bright and
 * stable, the most common chord.'. A text with no leading name, such as 'Vintage
 * color, softens the harmony.', is returned as it is. The English texts written
 * first put non-breaking spaces around the hyphen, hence the \s.
 *
 * @param {string} text - A description
 * @returns {string}
 */
function withoutLeadingName(text) {
    const match = /^.+?\s-\s(.+)$/s.exec(text);
    if (!match) return text;
    const rest = match[1];
    return rest.charAt(0).toLocaleUpperCase(i18n.getCurrentLanguage()) + rest.slice(1);
}

function showTooltip(element, text) {
    const tooltip = document.getElementById('chordTooltip') || createTooltip();
    tooltip.textContent = text;

    const rect = element.getBoundingClientRect();
    tooltip.style.left = rect.left + rect.width / 2 + 'px';
    tooltip.style.top = (rect.top - 10) + 'px';
    tooltip.style.transform = 'translate(-50%, -100%)';

    setTimeout(() => tooltip.classList.add('visible'), TIMING.TOOLTIP_DELAY);
}

function createTooltip() {
    const existing = document.getElementById('chordTooltip');
    if (existing) return existing;

    const tooltip = document.createElement('div');
    tooltip.id = 'chordTooltip';
    tooltip.className = 'tooltip';
    tooltip.style.position = 'fixed';
    document.body.appendChild(tooltip);

    return tooltip;
}

// A mode's name in the current language, or its own value if it has none
function getModeName(mode) {
    return i18n.has(`modes.${mode}.name`) ? i18n.t(`modes.${mode}.name`) : mode;
}

// Populate select elements.
// Called again on every language change, so each list is emptied first and the
// current selection restored - otherwise switching language stacks a second
// copy of every key, mode and progression onto the dropdowns.
function populateSelects() {
    const keySelect = document.getElementById('keySelect');
    const modeSelect = document.getElementById('modeSelect');
    const progressionSelect = document.getElementById('progressionSelect');
    keySelect.replaceChildren();
    modeSelect.replaceChildren();
    progressionSelect.replaceChildren();

    // Keys
    keys.forEach(key => {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = key;
        keySelect.appendChild(option);
    });

    // Modes (now all strings - get display info from i18n)
    Object.entries(modes).forEach(([category, modeList]) => {
        const optgroup = document.createElement('optgroup');
        optgroup.label = i18n.t(`modeCategories.${category}`);
        modeList.forEach(modeValue => {
            const option = document.createElement('option');
            option.value = modeValue;

            option.textContent = getModeName(modeValue);

            // Get translated description for tooltip
            const translatedDescription = i18n.t(`modes.${modeValue}.description`);
            if (translatedDescription && translatedDescription !== `modes.${modeValue}.description`) {
                option.title = translatedDescription;
            }

            optgroup.appendChild(option);
        });
        modeSelect.appendChild(optgroup);
    });

    // Progressions (get display info from i18n)
    Object.entries(progressions).forEach(([category, progList]) => {
        const optgroup = document.createElement('optgroup');
        optgroup.label = i18n.t(`progressionCategories.${category}`);
        progList.forEach(prog => {
            const option = document.createElement('option');
            option.value = prog.value;
            option.dataset.category = category;
            const progKey = `progressions.${category}.${prog.value}`;

            // Get translated name (fallback to progression value)
            const translatedName = i18n.t(`${progKey}.name`);
            const displayName = (translatedName && translatedName !== `${progKey}.name`)
                ? translatedName
                : prog.value;

            // Get translated nickname
            const translatedNickname = i18n.t(`${progKey}.nickname`);
            const displayNickname = (translatedNickname && translatedNickname !== `${progKey}.nickname`)
                ? translatedNickname
                : '';

            option.textContent = displayNickname ? `${displayName} (${displayNickname})` : displayName;

            // Get translated description for tooltip
            const translatedDescription = i18n.t(`${progKey}.description`);
            if (translatedDescription && translatedDescription !== `${progKey}.description`) {
                option.title = translatedDescription;
            }

            optgroup.appendChild(option);
        });
        progressionSelect.appendChild(optgroup);
    });

    // Restore the current selection - repopulating cleared it
    keySelect.value = selectedKey;
    modeSelect.value = selectedMode;
    // By value and genre: the same value can head several genres' entries
    selectProgressionOption(progressionSelect, selectedProgression, selectedCategory);
    // and the Chord Matcher's filter on the new options
    filterKeyModeDropdowns();
}

// Update progression name
function updateProgressionName() {
    const key = selectedKey.split('/')[0];

    if (generationMode === 'template') {
        // Progression Palette Mode: Key + Progression
        const prog = selectedProgression.replaceAll(/—/g, '-');
        progressionName = `${key}_${prog}`;
    } else {
        // Scale Mode: Key + Mode
        const modeShort = selectedMode.slice(0, 3);
        progressionName = `${key}_${modeShort}_Scale-Exploration`;
    }

    document.getElementById('progressionName').value = progressionName;
}

function generateProgressions() {
    if (generationMode === 'template' && selectedMode === 'Locrian' && selectedProgression.includes('I—IV—V')) {
        console.warn('⚠️ Locrian\'s diminished tonic makes this progression unusual');
    }

    variants = generateVariants({
        key: selectedKey,
        mode: selectedMode,
        progression: selectedProgression,
        category: selectedCategory,
        generationMode,
        chordRequirements
    });

    if (generationMode === 'template' && variants.length < VARIANT_STYLES.length) {
        console.log(`Generated ${variants.length} unique variant(s) out of ${VARIANT_STYLES.length}`);
    }

    renderProgressions();
    hasGeneratedOnce = true;
}

// The scale a generated set is actually built from. Scale Mode uses the chosen
// mode; Progression Palette Mode analyses everything against the parallel major
// and leaves the Mode/Scale selector disabled, so reporting a stale mode there
// would mislabel both the card and the exported files.
function getReferenceScaleName() {
    return generationMode === 'scale' ? selectedMode : 'Major';
}

// The parameters modules/mpcNaming.js needs to name a variant - the single
// authority on both the MPC display name and the export file name, so every
// export path (single file, ZIP, MIDI) builds from the same values. Nickname
// is read straight from English regardless of interface language (D2).
function getNamingParams(variant) {
    if (generationMode === 'scale') {
        return {
            generationMode: 'scale',
            modeCategory: findModeCategory(selectedMode),
            mode: selectedMode
        };
    }

    const category = findProgressionCategory(selectedProgression, selectedCategory);
    const nickname = i18n.tEnglish(`progressions.${category}.${selectedProgression}.nickname`);
    return {
        generationMode: 'template',
        category,
        nickname,
        value: selectedProgression,
        style: (variant.styles || [variant.name]).join('+')
    };
}

// The .progression JSON payload, shared by the single-file, ZIP and (via the
// pack builder) CI export paths so they can never diverge in shape.
function buildProgressionPayload(variant, { key, scale, name }) {
    return {
        progression: {
            name,
            rootNote: key,
            scale,
            recordingOctave: 2,
            chords: variant.pads.map((pad, idx) => ({
                name: pad.chordName,
                role: idx === 0 ? "Root" : "Normal",
                notes: pad.notes
            }))
        }
    };
}

function downloadSingleProgression(variant) {
    const keyName = selectedKey.split('/')[0];
    const namingParams = getNamingParams(variant);
    const fileName = buildExportFileName({ key: selectedKey, extension: 'progression', ...namingParams });
    const name = buildMpcDisplayName(namingParams);

    const progressionData = buildProgressionPayload(variant, { key: keyName, scale: getReferenceScaleName(), name });

    const blob = new Blob([JSON.stringify(progressionData, null, 4)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function downloadSingleMIDI(variant) {
    const namingParams = getNamingParams(variant);
    // downloadMIDIFile() appends '.mid' itself, and the bare name also becomes
    // the MIDI track name - strip the extension buildExportFileName() added.
    const fileName = buildExportFileName({ key: selectedKey, extension: 'mid', ...namingParams }).replace(/\.mid$/, '');

    // Get chord data from pads
    const chords = variant.pads.map(pad => ({
        name: pad.chordName,
        notes: pad.notes
    }));

    // Get indices of progression chords (chords that are part of the core progression)
    const progressionChordIndices = variant.pads
        .map((pad, idx) => pad.isProgressionChord ? idx : null)
        .filter(idx => idx !== null);

    try {
        const midiData = generateMIDIFile(chords, fileName, progressionChordIndices);
        downloadMIDIFile(midiData, fileName);
    } catch (error) {
        console.error('Failed to export MIDI file:', error);
        showNotification(i18n.t('errors.midiExportFailed'), 'error');
    }
}

// The listeners of the area that holds the cards. It outlives them: once, at
// start-up, not at each rendering
function initProgressionsArea() {
    const container = document.getElementById('progressionsContainer');

    // Ensure tooltip is hidden when pointer leaves the progression area (desktop)
    if (hasHover) {
        container.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });
    }

    // Click outside any chord pad to reset voice leading colors (both desktop and tablet)
    container.addEventListener('click', function(e) {
        // Check if click was on a chord pad or inside one
        const clickedPad = e.target.closest('.chord-pad');
        if (!clickedPad && voiceLeadingLocked) {
            // Clicked outside all pads, reset voice leading
            deactivateVoiceLeadingHover(voiceLeadingLocked);
            voiceLeadingLocked = null;
        }
    });

    // Pads by keyboard: one tab stop per grid, the arrows move inside it, Enter
    // and Space play the pad as a click does
    const ARROWS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 };
    container.addEventListener('keydown', function(e) {
        const pad = e.target.closest('.chord-pad');
        if (!pad || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;

        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (!e.repeat) pad.click();
        } else if (e.key in ARROWS) {
            e.preventDefault();
            const pads = Array.from(pad.closest('.chord-grid').querySelectorAll('.chord-pad'));
            const from = pads.indexOf(pad);
            const to = from + ARROWS[e.key];
            const sameRow = Math.floor(from / 4) === Math.floor(to / 4);
            if (!pads[to] || (Math.abs(ARROWS[e.key]) === 1 && !sameRow)) return;
            pad.tabIndex = -1;
            pads[to].tabIndex = 0;
            pads[to].focus();
        }
    });

    // The tooltip a pad shows under the pointer, for the pad reached by keyboard
    container.addEventListener('focusin', function(e) {
        if (!e.target.matches('.chord-pad:focus-visible')) return;
        const text = getPadTooltipText(e.target);
        if (text) showTooltip(e.target, text);
    });
    container.addEventListener('focusout', function(e) {
        if (e.target.matches('.chord-pad')) document.getElementById('chordTooltip')?.classList.remove('visible');
    });
}

// Name the cards' download buttons, which show only an icon, for the view
function labelDownloadButtons() {
    const label = i18n.t(currentContext === 'midi' ? 'tooltips.downloadVariantMidi' : 'tooltips.downloadVariantProgression');
    document.querySelectorAll('.download-btn').forEach(btn => btn.setAttribute('aria-label', label));
}

// Helper: Activate voice leading hover effect for a pad
function activateVoiceLeadingHover(pad) {
    const referenceNotesStr = pad.getAttribute('data-notes');
    if (!referenceNotesStr) return;

    const referenceNotes = referenceNotesStr.split(',').map(Number);
    const card = pad.closest('.progression-card');
    if (!card) return;

    const allPads = card.querySelectorAll('.chord-pad');

    // Add hover-reference class to this pad
    pad.classList.add('vl-hover-reference');

    // Recalculate colors for all other pads
    const hoverLegend = i18n.t('variants.voiceLeadingHoverLegend');
    allPads.forEach(otherPad => {
        if (otherPad === pad) return; // Skip self

        const otherNotesStr = otherPad.getAttribute('data-notes');
        if (!otherNotesStr) return;

        const otherNotes = otherNotesStr.split(',').map(Number);
        const vlAnalysis = analyzeVoiceLeading(referenceNotes, otherNotes);

        // Remove existing voice leading classes
        otherPad.classList.remove('vl-smooth', 'vl-moderate', 'vl-leap');

        if (vlAnalysis && vlAnalysis.smoothness !== undefined) {
            let newClass;
            if (vlAnalysis.smoothness >= 4) {
                newClass = 'vl-smooth';
            } else if (vlAnalysis.smoothness >= 2) {
                newClass = 'vl-moderate';
            } else {
                newClass = 'vl-leap';
            }
            otherPad.classList.add(newClass);
            otherPad.setAttribute('data-hover-voice-leading', hoverLegend);
        }
    });
}

// Helper: Deactivate voice leading hover effect
function deactivateVoiceLeadingHover(pad) {
    pad.classList.remove('vl-hover-reference');
    const card = pad.closest('.progression-card');
    if (!card) return;

    const allPads = card.querySelectorAll('.chord-pad');

    allPads.forEach(otherPad => {
        // Restore original classes
        otherPad.classList.remove('vl-smooth', 'vl-moderate', 'vl-leap');
        const originalClass = otherPad.getAttribute('data-original-vl-class');
        if (originalClass) {
            otherPad.classList.add(originalClass);
        }
        // Remove hover tooltip
        otherPad.removeAttribute('data-hover-voice-leading');
    });
}

function renderProgressions() {
    const container = document.getElementById('progressionsContainer');
    container.innerHTML = '';
    // The pad that held the colours went with the old cards
    voiceLeadingLocked = null;

    variants.forEach((variant, index) => {
        const card = document.createElement('div');
        card.className = 'progression-card';

        // Create grid HTML for pads (reverse rows for MPC layout)
        const rows = [[], [], [], []];
        variant.pads.forEach(pad => {
            rows[pad.row - 1].push(pad);
        });

        // Calculate progression perimeter edges
        const progressionChordCount = variant.pads.filter(p => p.isProgressionChord).length;
        const progressionPadEdges = new Map();

        if (progressionChordCount > 0) {
            // Progression pads fill sequentially: rows from bottom to top (after reversal), left to right
            // Determine grid boundaries of progression pads
            const lastRow = Math.ceil(progressionChordCount / 4);
            const padsInLastRow = progressionChordCount % 4 || 4;

            variant.pads.forEach(pad => {
                if (pad.isProgressionChord) {
                    const edges = {
                        top: pad.id <= 4,  // First 4 pads
                        bottom: Math.ceil(pad.id / 4) === lastRow,  // Last row of progression
                        left: (pad.id - 1) % 4 === 0,  // Column 1
                        right: pad.id % 4 === 0 || (Math.ceil(pad.id / 4) === lastRow && (pad.id - 1) % 4 === padsInLastRow - 1)  // Column 4 or last in incomplete row
                    };
                    progressionPadEdges.set(pad.id, edges);
                }
            });
        }

        // The pad the others are coloured against until one is hovered or locked
        const referencePad = tonicPad(variant.pads);

        const gridHTML = rows.reverse().map((row, rowIndex) =>
            row.map((pad, padIndexInRow) => {
                const roleText = getChordTooltip(pad.romanNumeral, pad.chordType, variant.tonality);

                // Calculate voice leading distance from tonic (default state)
                let voiceLeadingClass = '';
                const voiceLeadingLegend = i18n.t('variants.voiceLeadingLegend');

                if (pad !== referencePad) {
                    const vlAnalysis = analyzeVoiceLeading(referencePad.notes, pad.notes);

                    if (vlAnalysis) {
                        // Color code based on distance from tonic
                        if (vlAnalysis.smoothness >= 4) {
                            voiceLeadingClass = 'vl-smooth';  // Close to tonic
                        } else if (vlAnalysis.smoothness >= 2) {
                            voiceLeadingClass = 'vl-moderate';  // Moderate distance
                        } else {
                            voiceLeadingClass = 'vl-leap';  // Far from tonic
                        }
                    }
                }

                // Slash notation when the bass, spelled as the chord spells it,
                // is not the root
                const inversionNotation = getInversionNotation(pad.spelling);
                const displayName = pad.chordName + inversionNotation;

                // Get progression edge attributes
                const edges = progressionPadEdges.get(pad.id);
                const edgeAttrs = edges ? `data-prog-edge-top="${edges.top}" data-prog-edge-bottom="${edges.bottom}" data-prog-edge-left="${edges.left}" data-prog-edge-right="${edges.right}"` : '';

                return `
                <div class="chord-pad ${pad.isProgressionChord ? 'progression-chord' : ''} ${pad.isChordMatcherChord ? 'chord-matcher-chord' : ''} ${voiceLeadingClass}"
                    role="button" tabindex="${pad.id === 1 ? 0 : -1}" aria-label="${escapeHtml(`${displayName} (${pad.romanNumeral}), PAD ${pad.id}`)}"
                    data-notes="${pad.notes.join(',')}" data-roman="${escapeHtml(pad.romanNumeral)}" data-quality="${escapeHtml(pad.quality)}" data-chord-type="${escapeHtml(pad.chordType || '')}" data-tonality="${escapeHtml(variant.tonality || '')}" data-role="${escapeHtml(roleText)}"
                    data-pad-id="${pad.id}" data-degree="${pad.degree ? degreePhraseKey(pad.degree) : ''}" data-original-vl-class="${voiceLeadingClass}"
                    data-voice-leading="${escapeHtml(voiceLeadingLegend)}" ${edgeAttrs}>
                    <div class="chord-text-column">
                        <div class="chord-pad-content">
                            <div class="chord-info">
                                <div class="chord-name">${escapeHtml(displayName)}</div>
                            </div>
                            <div class="pad-number">${hasTouch ? pad.id : 'PAD ' + pad.id}</div>
                        </div>
                        <div class="chord-quality">${escapeHtml(pad.quality)}</div>
                        <div class="chord-roman">${escapeHtml(pad.romanNumeral)}</div>
                    </div>
                    <div class="chord-info-column">
                        <div class="chord-role">${escapeHtml(roleText)}</div>
                        <div class="chord-notes">
                            ${(() => {
                                // Note names as generation spelled them, in voicing
                                // order: Csus4 reads C F G, the vi of A F# A C#
                                const noteStrings = pad.spelling.notes;

                                // Group notes in pairs for wrapping
                                const pairs = [];
                                for (let i = 0; i < noteStrings.length; i += 2) {
                                    const pair = noteStrings.slice(i, i + 2).join(' ');
                                    pairs.push(`<span class="note-pair">${escapeHtml(pair)}</span>`);
                                }
                                return pairs.join(' ');
                            })()}
                        </div>
                    </div>
                    <div class="chord-keyboard">${generateKeyboardSVG(pad.notes)}</div>
                    <div class="chord-guitar">${generateGuitarSVG(getGuitarChord(pad), pad, isLeftHanded)}</div>
                    <div class="chord-staff">${generateStaffSVG(pad.spelling.notes)}</div>
                </div>
            `;
            }).join('')
        ).join('');

        const progressionAnalysis = analyzeProgression(variant.pads, variant.tonality, getKeyOffset(selectedKey));

        // Calculate progression length for clarification text (already declared above for edge calculation)
        const progressionClarification = progressionChordCount > 0
            ? i18n.t('variants.progressionClarification', { count: progressionChordCount, next: progressionChordCount + 1 })
            : '';

        // Add voicing style annotation
        let voicingStyle = '';
        let uniquenessTooltip = '';

        const variantKey = variant.titleKey || variant.name;
        if (variantKey && i18n.has(`variants.${variantKey}.label`)) {
            voicingStyle = i18n.t(`variants.${variantKey}.label`);
            uniquenessTooltip = i18n.t(`variants.${variantKey}.tooltip`);
        }

        card.innerHTML = `
            <div class="progression-header">
                <div class="progression-info">
                    <div class="progression-title-row">
                        <div class="progression-title" data-tooltip="${escapeHtml(uniquenessTooltip)}">
                            <div class="title-line-1">${escapeHtml(generationMode === 'scale' ? progressionName : `${progressionName}_${variant.name}`)}</div>
                            ${voicingStyle ? `<div class="title-line-2">${escapeHtml(voicingStyle)}</div>` : ''}
                        </div>
                        <span class="progression-explainer">${escapeHtml(uniquenessTooltip)}</span>
                    </div>
                    <div class="progression-meta">
                        <span class="key">${escapeHtml(selectedKey)}</span>
                        <span class="pattern">${escapeHtml(generationMode === 'scale' ? selectedMode : selectedProgression)}</span>
                        ${cadenceBadge(variant)}
                        ${progressionAnalysis ? `<span class="analysis">${escapeHtml(progressionAnalysis)}</span>` : ''}
                        <span class="voice-leading-hint">${escapeHtml(progressionClarification)}${escapeHtml(i18n.t('variants.chordDistanceHint'))}</span>
                    </div>
                </div>
                <button class="download-btn" data-variant-index="${index}">
                    <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                    </svg>
                </button>
            </div>
            <div class="chord-grid" role="group" aria-label="${escapeHtml(generationMode === 'scale' ? progressionName : `${progressionName}_${variant.name}`)}">${gridHTML}</div>
            <div class="voice-leading-hint-bottom">${escapeHtml(progressionClarification)}${escapeHtml(i18n.t('variants.chordDistanceHint'))}</div>
        `;

        container.appendChild(card);
    });

    // Tablet: Setup tap-to-show tooltip for progression titles
    if (hasTouch && !hasHover) {
        container.querySelectorAll('.progression-title').forEach(title => {
            const tooltipText = title.dataset.tooltip;
            if (tooltipText) {
                title.addEventListener('click', function(e) {
                    const currentElement = e.currentTarget;
                    e.stopPropagation();

                    const tooltip = document.getElementById('chordTooltip');
                    if (tooltip && tooltip.classList.contains('visible') && activeTooltip === currentElement) {
                        // Already showing this tooltip, hide it
                        tooltip.classList.remove('visible');
                        activeTooltip = null;
                    } else {
                        // Show tooltip
                        showTooltip(currentElement, tooltipText);
                        activeTooltip = currentElement;

                        // Auto-hide after 5 seconds
                        setTimeout(() => {
                            if (activeTooltip === currentElement) {
                                const tooltip = document.getElementById('chordTooltip');
                                if (tooltip) tooltip.classList.remove('visible');
                                activeTooltip = null;
                            }
                        }, 5000);
                    }
                });
            }
        });

        // Also handle cadence tooltips on touch devices
        container.querySelectorAll('.cadence').forEach(cadence => {
            const tooltipText = cadence.dataset.tooltip;
            if (tooltipText) {
                cadence.addEventListener('click', function(e) {
                    const currentElement = e.currentTarget;
                    e.stopPropagation();

                    const tooltip = document.getElementById('chordTooltip');
                    if (tooltip && tooltip.classList.contains('visible') && activeTooltip === currentElement) {
                        tooltip.classList.remove('visible');
                        activeTooltip = null;
                    } else {
                        showTooltip(currentElement, tooltipText);
                        activeTooltip = currentElement;

                        setTimeout(() => {
                            if (activeTooltip === currentElement) {
                                const tooltip = document.getElementById('chordTooltip');
                                if (tooltip) tooltip.classList.remove('visible');
                                activeTooltip = null;
                            }
                        }, 5000);
                    }
                });
            }
        });
    }

    // Add hover handlers for cadence tooltips (desktop)
    if (hasHover) {
        container.querySelectorAll('.cadence').forEach(cadence => {
            const tooltipText = cadence.dataset.tooltip;
            if (tooltipText) {
                cadence.addEventListener('pointerenter', function() {
                    showTooltip(this, tooltipText);
                });
                cadence.addEventListener('pointerleave', function() {
                    const tooltip = document.getElementById('chordTooltip');
                    if (tooltip) tooltip.classList.remove('visible');
                });
            }
        });
    }

    // Add hover handlers for tooltips and interactive voice leading
    // Using pointer events (supports both mouse and touch)
    container.querySelectorAll('.chord-pad').forEach(pad => {
        // Desktop: Hover + Click-to-lock voice leading
        if (hasHover) {
            pad.addEventListener('pointerenter', function() {
                // Activate voice leading hover effect (only if not locked on another pad)
                if (!voiceLeadingLocked || voiceLeadingLocked === this) {
                    activateVoiceLeadingHover(this);
                }

                // Always show tooltip on hover (even if voice leading is locked elsewhere)
                const tooltipText = getPadTooltipText(this);
                if (tooltipText) showTooltip(this, tooltipText);
            });

            pad.addEventListener('pointerleave', function() {
                // Don't clear locked voice leading on leave
                if (voiceLeadingLocked !== this) {
                    deactivateVoiceLeadingHover(this);
                }

                // Always hide tooltip on leave
                const tooltip = document.getElementById('chordTooltip');
                if (tooltip) tooltip.classList.remove('visible');
            });

            // Click to lock/unlock voice leading (desktop)
            pad.addEventListener('click', function(e) {
                // Don't interfere with card click if Shift/Ctrl/Alt pressed
                if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) {
                    return;
                }

                const currentPad = e.currentTarget;

                // Clear any previous lock on a DIFFERENT pad
                if (voiceLeadingLocked && voiceLeadingLocked !== currentPad) {
                    deactivateVoiceLeadingHover(voiceLeadingLocked);
                }

                // Lock voice leading to this pad (even if already locked)
                // This allows playing the same note twice without losing chord distance hints
                activateVoiceLeadingHover(currentPad);
                voiceLeadingLocked = currentPad;

                // Don't stop propagation - allow chord to play
            }, { capture: true }); // Use capture to run before the play handler
        }

        // Touch device: Long-press for voice leading lock AND tooltip
        if (hasTouch && !hasHover) {
            let longPressTimer = null;

            pad.addEventListener('pointerdown', function(e) {
                const currentPad = e.currentTarget;

                longPressTimer = setTimeout(() => {
                    // Long press: toggle voice leading visualization (ALL contexts)
                    if (voiceLeadingLocked === currentPad) {
                        // Already locked on this pad, unlock it
                        deactivateVoiceLeadingHover(currentPad);
                        voiceLeadingLocked = null;
                    } else {
                        // Clear any previous lock
                        if (voiceLeadingLocked) {
                            deactivateVoiceLeadingHover(voiceLeadingLocked);
                        }
                        // Lock voice leading to this pad
                        activateVoiceLeadingHover(currentPad);
                        voiceLeadingLocked = currentPad;
                    }

                    // Also show the tooltip: the chord in words, and its description
                    // except in the Keyboard view, which prints it on the card
                    {
                        const roleText = getPadTooltipText(currentPad);
                        if (roleText) {
                            showTooltip(currentPad, roleText);
                            activeTooltip = currentPad;
                            // Auto-hide after 3 seconds
                            setTimeout(() => {
                                if (activeTooltip === currentPad) {
                                    const tooltip = document.getElementById('chordTooltip');
                                    if (tooltip) tooltip.classList.remove('visible');
                                    activeTooltip = null;
                                }
                            }, 3000);
                        }
                    }

                    // Haptic feedback if available
                    if (navigator.vibrate) {
                        navigator.vibrate(50);
                    }
                }, 500); // 500ms for long press
            });

            pad.addEventListener('pointerup', function(e) {
                if (longPressTimer) {
                    clearTimeout(longPressTimer);
                }
            });

            pad.addEventListener('pointercancel', function(e) {
                if (longPressTimer) {
                    clearTimeout(longPressTimer);
                }
            });
        }
    });

    // Add click handlers for playing chords
    container.querySelectorAll('.chord-pad').forEach(pad => {
        pad.addEventListener('click', function() {
            const notes = this.getAttribute('data-notes').split(',').map(Number);

            // In staff context, play notes sequentially as eighth notes at 90 BPM
            if (currentContext === 'staff') {
                playNotesSequentially(notes);
                this.classList.add('playing');
                // Remove playing class after all notes have played
                const totalDuration = getSequentialDuration(notes.length);
                setTimeout(() => this.classList.remove('playing'), totalDuration);
            } else {
                // In other contexts, play as a chord
                playChord(notes);
                this.classList.add('playing');
                setTimeout(() => this.classList.remove('playing'), TIMING.PLAYING_FLASH);
            }
        });
    });

    // Add click handlers for individual download buttons
    container.querySelectorAll('.download-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            const variantIndex = parseInt(this.getAttribute('data-variant-index'));
            if (currentContext === 'midi') {
                downloadSingleMIDI(variants[variantIndex]);
            } else {
                downloadSingleProgression(variants[variantIndex]);
            }
        });
    });

    // Add custom tooltips for download buttons (desktop only)
    if (hasHover) {
        container.querySelectorAll('.download-btn').forEach(btn => {
            btn.addEventListener('pointerenter', function() {
                const key = currentContext === 'midi' ? 'tooltips.downloadVariantMidi' : 'tooltips.downloadVariantProgression';
                showTooltip(this, i18n.t(key));
            });
            btn.addEventListener('pointerleave', function() {
                const tooltip = document.getElementById('chordTooltip');
                if (tooltip) tooltip.classList.remove('visible');
            });
        });
    }

    labelDownloadButtons();
    container.classList.remove('hidden');
    document.getElementById('downloadAllBtn').style.display = 'block';
}

function exportProgressions() {
    if (variants.length === 0) {
        showNotification(i18n.t('errors.generateFirst'), 'warning');
        return;
    }

    const zip = new JSZip();
    const keyName = selectedKey.split('/')[0];
    const scale = getReferenceScaleName();

    variants.forEach(variant => {
        const namingParams = getNamingParams(variant);
        const fileName = buildExportFileName({ key: selectedKey, extension: 'progression', ...namingParams });
        const name = buildMpcDisplayName(namingParams);
        const progressionData = buildProgressionPayload(variant, { key: keyName, scale, name });

        zip.file(fileName, JSON.stringify(progressionData, null, 4));
    });

    zip.generateAsync({ type: 'blob' }).then(blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = sanitizeFileName(`${progressionName}_All-Variants`) + '.zip';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    });
}

async function exportAllMIDI() {
    if (variants.length === 0) {
        showNotification(i18n.t('errors.generateFirst'), 'warning');
        return;
    }

    // Prepare progression data for MIDI export
    const progressionsData = variants.map(variant => {
        const namingParams = getNamingParams(variant);
        // downloadAllMIDIFiles() appends '.mid' itself, and the bare name also
        // becomes the MIDI track name - strip the extension buildExportFileName() added.
        const fileName = buildExportFileName({ key: selectedKey, extension: 'mid', ...namingParams }).replace(/\.mid$/, '');

        // Get chord data from pads
        const chords = variant.pads.map(pad => ({
            name: pad.chordName,
            notes: pad.notes
        }));

        // Get indices of progression chords (chords that are part of the core progression)
        const progressionChordIndices = variant.pads
            .map((pad, idx) => pad.isProgressionChord ? idx : null)
            .filter(idx => idx !== null);

        return {
            name: fileName,
            chords: chords,
            progressionChordIndices: progressionChordIndices
        };
    });

    try {
        await downloadAllMIDIFiles(progressionsData, progressionName);
    } catch (error) {
        console.error('Failed to export MIDI files:', error);
        showNotification(i18n.t('errors.midiExportFailed'), 'error');
    }
}

// Update all translatable elements in the page
function updatePageTranslations() {
    // Update all elements with data-i18n attributes
    document.querySelectorAll('[data-i18n]').forEach(element => {
        const key = element.getAttribute('data-i18n');
        const translation = i18n.t(key);

        // Update text content, preserving any child elements
        if (element.children.length === 0) {
            element.textContent = translation;
        } else {
            // For elements with children, only update text nodes
            Array.from(element.childNodes).forEach(node => {
                if (node.nodeType === Node.TEXT_NODE) {
                    node.textContent = translation;
                }
            });
        }
    });

    // Names of the controls that have no visible label
    document.querySelectorAll('[data-i18n-aria-label]').forEach(element => {
        element.setAttribute('aria-label', i18n.t(element.getAttribute('data-i18n-aria-label')));
    });

    // Repopulate dropdowns with translated text
    populateSelects();
}

// Event listeners
document.addEventListener('DOMContentLoaded', async function() {
    // Initialize i18n with current language
    const currentLang = i18n.getCurrentLanguage();
    const languageSelect = document.getElementById('languageSelect');
    if (languageSelect) {
        // Populate language selector dynamically from i18n
        const availableLanguages = i18n.getAvailableLanguages();
        languageSelect.innerHTML = '';
        availableLanguages.forEach(lang => {
            const option = document.createElement('option');
            option.value = lang.code;
            option.textContent = lang.name;
            languageSelect.appendChild(option);
        });
        languageSelect.value = currentLang;

        // Add language change event listener
        languageSelect.addEventListener('change', async function() {
            const newLang = this.value;
            await i18n.setLanguage(newLang);
            updatePageTranslations();

            // These two labels are written from JS, so the data-i18n sweep
            // above cannot reach them
            switchContext(currentContext);
            switchGenerationMode(generationMode, true);

            // Nor the Chord Matcher's list and suggestions
            renderChordRequirements();
            refreshMatcherResults();

            // Re-render progressions if they've been generated
            if (hasGeneratedOnce && variants.length > 0) {
                renderProgressions();
            }
        });
    }

    // Load language before populating selects (with English kept in memory as
    // the fallback for any key the chosen language has not translated yet)
    await i18n.loadLanguageWithFallback(currentLang);

    initAudioContext();
    initMIDI();
    initProgressionsArea();

    // Update translations and populate selects
    updatePageTranslations();

    // Load preferences: URL params take priority over localStorage
    const prefsToApply = loadPreferences();

    let savedGenerationMode = 'template'; // Default to template mode
    if (prefsToApply) {
        const applied = applyPreferences(prefsToApply);
        // CRITICAL: Update state variables from applied preferences
        if (applied) {
            if (applied.key) selectedKey = applied.key;
            if (applied.mode) selectedMode = applied.mode;
            if (applied.progression) {
                selectedProgression = applied.progression;
                // Falls back to the first genre listing the value when the
                // preferences predate genres or named one that does not list it
                selectedCategory = findProgressionCategory(applied.progression, applied.genre || null);
            }
            if (applied.leftHanded !== undefined) isLeftHanded = applied.leftHanded;
            // Restore saved context (will be applied after event listeners are set up)
            if (applied.context) {
                // Don't call switchContext yet, just store it for later
                currentContext = applied.context;
            }
            // Restore saved generation mode
            if (applied.generationMode) {
                savedGenerationMode = applied.generationMode;
            }
        }
    }

    updateProgressionName();
    renderChordRequirements(); // Initialize chord requirements display
    document.getElementById('chordMatcherToggle').addEventListener('click', toggleChordMatcher);
    document.getElementById('addChordBtn').addEventListener('click', addChordRequirement);
    document.getElementById('clearChordsBtn').addEventListener('click', clearChordRequirements);

    // Initialize generation mode (restore saved mode or default to template)
    switchGenerationMode(savedGenerationMode, true); // skipSave=true during initialization
    // Update radio button to match restored mode
    if (savedGenerationMode === 'scale') {
        document.getElementById('scaleModeRadio').checked = true;
    } else {
        document.getElementById('paletteModeRadio').checked = true;
    }

    // Add event listeners for generation mode toggle
    document.getElementById('paletteModeRadio').addEventListener('change', function() {
        if (this.checked) switchGenerationMode('template');
    });
    document.getElementById('scaleModeRadio').addEventListener('change', function() {
        if (this.checked) switchGenerationMode('scale');
    });

    document.getElementById('keySelect').addEventListener('change', function() {
        selectedKey = this.value;
        keepSelectionCompatible();
        updateProgressionName();
        saveSelection();
        refreshMatcherResults();
        regenerateIfGenerated();
    });

    document.getElementById('modeSelect').addEventListener('change', function() {
        selectedMode = this.value;
        updateProgressionName();
        saveSelection();
        refreshMatcherResults();
        regenerateIfGenerated();
    });

    document.getElementById('progressionSelect').addEventListener('change', function() {
        selectedProgression = this.value;
        selectedCategory = findProgressionCategory(this.value, this.selectedOptions[0]?.dataset.category || null);
        updateProgressionName();
        saveSelection();
        regenerateIfGenerated();
    });

    document.getElementById('progressionName').addEventListener('input', function() {
        progressionName = this.value;
    });

    document.getElementById('generateBtn').addEventListener('click', generateProgressions);

    // Handle Download/Print button based on context
    document.getElementById('downloadAllBtn').addEventListener('click', () => {
        if (currentContext === 'mpc') {
            exportProgressions();
        } else if (currentContext === 'midi') {
            exportAllMIDI();
        } else {
            printAllProgressions();
        }
    });

    // Context tab switching
    document.querySelectorAll('.context-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            const context = tab.getAttribute('data-context');
            switchContext(context);
        });
    });

    // Custom tooltips for mode option labels (desktop only)
    if (hasHover) {
        const paletteModeLabel = document.getElementById('paletteModeLabel');
        paletteModeLabel.addEventListener('pointerenter', function() {
            showTooltip(this, i18n.t('tooltips.paletteMode'));
        });
        paletteModeLabel.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });

        const scaleModeLabel = document.getElementById('scaleModeLabel');
        scaleModeLabel.addEventListener('pointerenter', function() {
            showTooltip(this, i18n.t('tooltips.scaleMode'));
        });
        scaleModeLabel.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });

        // Custom tooltip for MIDI selector
        const midiSelector = document.getElementById('midiSelector');
        midiSelector.addEventListener('pointerenter', function() {
            showTooltip(this, i18n.t('tooltips.keyboardShortcuts'));
        });
        midiSelector.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });

        // Custom tooltip for the MPC Pads context tab
        const mpcTab = document.querySelector('.context-tab[data-context="mpc"]');
        mpcTab.addEventListener('pointerenter', function() {
            showTooltip(this, i18n.t('tooltips.mpcPads'));
        });
        mpcTab.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });

        // Custom tooltip for the download/print-all button (dynamic based on context)
        const downloadAllBtn = document.getElementById('downloadAllBtn');
        downloadAllBtn.addEventListener('pointerenter', function() {
            const key = currentContext === 'mpc' ? 'tooltips.downloadAllProgression'
                      : currentContext === 'midi' ? 'tooltips.downloadAllMidi'
                      : null;
            if (key) showTooltip(this, i18n.t(key));
        });
        downloadAllBtn.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });

        // Custom tooltips for progressionSelect (dynamic based on state)
        const progressionSelect = document.getElementById('progressionSelect');
        progressionSelect.addEventListener('pointerenter', function() {
            if (this.disabled) {
                showTooltip(this, i18n.t('tooltips.progressionPaletteDisabled'));
            } else {
                showTooltip(this, i18n.t('tooltips.progressionPaletteEnabled'));
            }
        });
        progressionSelect.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });

        // Custom tooltips for modeSelect (dynamic based on state)
        const modeSelect = document.getElementById('modeSelect');
        modeSelect.addEventListener('pointerenter', function() {
            if (this.disabled) {
                showTooltip(this, i18n.t('tooltips.modeSelectDisabled'));
            }
            // No tooltip when enabled (empty state)
        });
        modeSelect.addEventListener('pointerleave', function() {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip) tooltip.classList.remove('visible');
        });
    }

    // Tablet/Touch: Tap to show tooltips (with auto-hide)
    if (hasTouch && !hasHover) {
        // Helper to toggle tooltip on tap
        function setupTapTooltip(element, tooltipTextOrCallback) {
            element.addEventListener('click', function(e) {
                const currentElement = e.currentTarget;

                // If element is a label, allow the click to propagate (for radio/checkbox)
                if (element.tagName === 'LABEL') {
                    // Don't prevent default, let the label work normally
                } else {
                    e.stopPropagation();
                }

                // Get tooltip text (can be string or function)
                const tooltipText = typeof tooltipTextOrCallback === 'function'
                    ? tooltipTextOrCallback.call(currentElement)
                    : tooltipTextOrCallback;

                if (tooltipText) {
                    const tooltip = document.getElementById('chordTooltip');
                    if (tooltip && tooltip.classList.contains('visible') && activeTooltip === currentElement) {
                        // Already showing this tooltip, hide it
                        tooltip.classList.remove('visible');
                        activeTooltip = null;
                    } else {
                        // Show tooltip
                        showTooltip(currentElement, tooltipText);
                        activeTooltip = currentElement;

                        // Auto-hide after 5 seconds
                        setTimeout(() => {
                            if (activeTooltip === currentElement) {
                                const tooltip = document.getElementById('chordTooltip');
                                if (tooltip) tooltip.classList.remove('visible');
                                activeTooltip = null;
                            }
                        }, 5000);
                    }
                }
            });
        }

        // Hide tooltip when tapping outside
        document.addEventListener('click', function(e) {
            const tooltip = document.getElementById('chordTooltip');
            if (tooltip && activeTooltip && !activeTooltip.contains(e.target)) {
                tooltip.classList.remove('visible');
                activeTooltip = null;
            }
        });

        // Setup tap tooltips for labels
        const paletteModeLabel = document.getElementById('paletteModeLabel');
        setupTapTooltip(paletteModeLabel, () => i18n.t('tooltips.paletteMode'));

        const scaleModeLabel = document.getElementById('scaleModeLabel');
        setupTapTooltip(scaleModeLabel, () => i18n.t('tooltips.scaleMode'));

        // MIDI selector (informational only, keyboard doesn't work on tablets)
        const midiSelector = document.getElementById('midiSelector');
        setupTapTooltip(midiSelector, () => i18n.t('tooltips.keyboardShortcutsTouch'));

        // Progression select (dynamic tooltip)
        const progressionSelect = document.getElementById('progressionSelect');
        setupTapTooltip(progressionSelect, function() {
            return i18n.t(this.disabled ? 'tooltips.progressionPaletteDisabled' : 'tooltips.progressionPaletteEnabled');
        });

        // Mode select (dynamic tooltip)
        const modeSelect = document.getElementById('modeSelect');
        setupTapTooltip(modeSelect, function() {
            if (this.disabled) {
                return i18n.t('tooltips.modeSelectDisabled');
            }
            return null; // No tooltip when enabled
        });
    }

    // Left-handed toggle for guitar
    document.getElementById('leftHandedCheckbox').addEventListener('change', function() {
        isLeftHanded = this.checked;
        saveSelection();
        // Regenerate progressions to reflect the change
        const progressionsContainer = document.getElementById('progressionsContainer');
        if (!progressionsContainer.classList.contains('hidden')) {
            generateProgressions();
        }
    });

    // Handle print orientation based on context
    let printStyleElement = null;

    globalThis.addEventListener('beforeprint', () => {
        // Remove any existing print style
        if (printStyleElement) {
            printStyleElement.remove();
        }

        // Create dynamic @page rule based on current context
        printStyleElement = document.createElement('style');
        if (currentContext === 'keyboard' || currentContext === 'staff') {
            // Keyboard and staff diagrams are wide - use landscape
            printStyleElement.textContent = '@page { size: landscape; margin: 1cm; }';
        } else {
            // Guitar and MPC use portrait (guitar diagrams are tall)
            printStyleElement.textContent = '@page { size: portrait; margin: 1cm; }';
        }
        document.head.appendChild(printStyleElement);
    });

    globalThis.addEventListener('afterprint', () => {
        // Clean up after printing
        if (printStyleElement) {
            printStyleElement.remove();
            printStyleElement = null;
        }
    });

    // Keyboard controls for triggering pads 1-16
    // Keys cvbndfgherty3456 map to pads, works with CAPS LOCK on
    const keyToPad = {
        'c': 1, 'v': 2, 'b': 3, 'n': 4,     // Bottom visual row (Row 1)
        'd': 5, 'f': 6, 'g': 7, 'h': 8,     // Row 2
        'e': 9, 'r': 10, 't': 11, 'y': 12,  // Row 3
        '3': 13, '4': 14, '5': 15, '6': 16  // Top visual row (Row 4)
    };

    // Track pressed keys to avoid key-repeat and for note-off
    const pressedKeys = new Map(); // key -> { notes, padElement }

    // Calculate visible area of element in viewport
    function getVisibleArea(element) {
        const rect = element.getBoundingClientRect();
        const viewportHeight = globalThis.innerHeight || document.documentElement.clientHeight;
        const viewportWidth = globalThis.innerWidth || document.documentElement.clientWidth;

        // Calculate intersection rectangle
        const visibleTop = Math.max(0, rect.top);
        const visibleBottom = Math.min(viewportHeight, rect.bottom);
        const visibleLeft = Math.max(0, rect.left);
        const visibleRight = Math.min(viewportWidth, rect.right);

        // Calculate visible area
        const visibleHeight = Math.max(0, visibleBottom - visibleTop);
        const visibleWidth = Math.max(0, visibleRight - visibleLeft);

        return visibleHeight * visibleWidth;
    }

    // Keydown: start playing chord
    document.addEventListener('keydown', (event) => {
        // Ignore if typing in an input field
        if (event.target.tagName === 'INPUT' || event.target.tagName === 'SELECT' || event.target.tagName === 'TEXTAREA') {
            return;
        }

        // Ignore if any modifier keys are pressed (allow browser shortcuts like Ctrl-R, Ctrl-T, etc.)
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
            return;
        }

        // Get key in lowercase to support CAPS LOCK
        const key = event.key.toLowerCase();
        const padNumber = keyToPad[key];

        if (padNumber) {
            // Ignore key-repeat
            if (pressedKeys.has(key)) {
                return;
            }

            // Prevent default browser behavior
            event.preventDefault();

            // Find the progression card with the most visible area in viewport
            const container = document.getElementById('progressionsContainer');
            const allCards = container.querySelectorAll('.progression-card');

            let mostVisibleCard = null;
            let maxVisibleArea = 0;

            allCards.forEach(card => {
                const visibleArea = getVisibleArea(card);
                if (visibleArea > maxVisibleArea) {
                    maxVisibleArea = visibleArea;
                    mostVisibleCard = card;
                }
            });

            // Find and play the pad in the most visible card
            if (mostVisibleCard) {
                const pads = mostVisibleCard.querySelectorAll('.chord-pad');
                pads.forEach(pad => {
                    const padText = pad.querySelector('.pad-number');
                    const expectedText = hasTouch ? `${padNumber}` : `PAD ${padNumber}`;
                    if (padText?.textContent === expectedText) {
                        const notes = pad.dataset.notes.split(',').map(Number);

                        // In staff context, play sequentially (click behavior)
                        if (currentContext === 'staff') {
                            playNotesSequentially(notes);
                            pad.classList.add('playing');
                            const totalDuration = getSequentialDuration(notes.length);
                            setTimeout(() => pad.classList.remove('playing'), totalDuration);
                        } else {
                            // Start sustained chord for keyboard
                            startChord(notes);
                            pad.classList.add('playing');

                            // Activate voice leading hover effect
                            activateVoiceLeadingHover(pad);

                            // Store for keyup event
                            pressedKeys.set(key, { notes, padElement: pad });
                        }
                    }
                });
            }
        }
    });

    // Keyup: stop playing chord
    document.addEventListener('keyup', (event) => {
        // Ignore if typing in an input field
        if (event.target.tagName === 'INPUT' || event.target.tagName === 'SELECT' || event.target.tagName === 'TEXTAREA') {
            return;
        }

        // Ignore if any modifier keys are pressed
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
            return;
        }

        // Get key in lowercase to support CAPS LOCK
        const key = event.key.toLowerCase();

        if (pressedKeys.has(key)) {
            const { notes, padElement } = pressedKeys.get(key);

            // Stop the chord
            stopChord(notes);

            // Remove visual feedback
            if (padElement) {
                padElement.classList.remove('playing');
                // Deactivate voice leading hover effect
                deactivateVoiceLeadingHover(padElement);
            }

            // Remove from pressed keys
            pressedKeys.delete(key);
        }
    });

    // Release all notes when the page loses focus or is hidden. 'blur' alone is
    // unreliable on mobile and on tab switches, which left notes hanging on an
    // external MIDI instrument with no way to silence them from the page.
    const releaseAllNotes = () => {
        stopAllNotes();

        // Clear visual feedback
        pressedKeys.forEach(({ padElement }) => {
            if (padElement) {
                padElement.classList.remove('playing');
            }
        });
        pressedKeys.clear();
    };

    globalThis.addEventListener('blur', releaseAllNotes);
    globalThis.addEventListener('pagehide', releaseAllNotes);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') releaseAllNotes();
    });

    // Tablet: Handle orientation changes smoothly
    if (hasTouch && isTablet) {
        let currentOrientation = globalThis.matchMedia("(orientation: portrait)").matches ? 'portrait' : 'landscape';

        // Listen for orientation changes
        const orientationQuery = globalThis.matchMedia("(orientation: portrait)");
        orientationQuery.addEventListener('change', (e) => {
            const newOrientation = e.matches ? 'portrait' : 'landscape';

            if (newOrientation !== currentOrientation) {
                currentOrientation = newOrientation;

                // Clear any locked voice leading visualization
                if (voiceLeadingLocked) {
                    deactivateVoiceLeadingHover(voiceLeadingLocked);
                    voiceLeadingLocked = null;
                }

                // Hide any active tooltips
                if (activeTooltip) {
                    const tooltip = document.getElementById('chordTooltip');
                    if (tooltip) tooltip.classList.remove('visible');
                    activeTooltip = null;
                }

                // If progressions have been generated, trigger a small delay to let CSS settle
                // This helps with rendering issues during orientation change
                if (hasGeneratedOnce) {
                    setTimeout(() => {
                        // Force a reflow to ensure CSS media queries take effect
                        void document.body.offsetHeight;
                    }, 100);
                }
            }
        });
    }

    // Initialize context (use saved context or default to 'mpc')
    switchContext(currentContext);

    registerServiceWorker();
});

/**
 * Register the service worker that makes the app work offline.
 * It shipped with the project but nothing ever registered it, so the offline
 * support the README promises was never actually switched on.
 */
function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // file:// pages have an opaque origin and cannot host a service worker
    if (globalThis.location.protocol !== 'https:' && globalThis.location.hostname !== 'localhost' && globalThis.location.hostname !== '127.0.0.1') {
        return;
    }

    navigator.serviceWorker.register('./service-worker.js')
        .then(registration => console.log('Offline support ready:', registration.scope))
        .catch(error => console.warn('Service worker registration failed:', error));
}
