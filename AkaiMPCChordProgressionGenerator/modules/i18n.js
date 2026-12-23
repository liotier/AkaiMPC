/**
 * Lightweight i18n Module
 * Handles translation loading, switching, and interpolation
 */

class I18n {
    constructor(defaultLang = 'en') {
        this.currentLang = defaultLang;
        this.translations = {};
        this.fallbackLang = 'en';
        this.loadingPromises = {};
        this.reportedMissing = new Set();
    }

    /**
     * Load a language plus the English fallback.
     * t() falls back to English for any key a translation file is missing, but
     * that only works if English is in memory - otherwise the untranslated keys
     * rendered as raw dotted paths ('progressionCategories.Funk/Groove').
     *
     * @param {string} lang - Language code
     * @returns {Promise} Resolves once the language is usable
     */
    async loadLanguageWithFallback(lang) {
        const [primary] = await Promise.allSettled([
            this.loadLanguage(lang),
            this.loadLanguage(this.fallbackLang)
        ]);
        if (primary.status === 'rejected') throw primary.reason;
        this.currentLang = lang;
        this.saveLanguage(lang);
    }

    /**
     * Load a language file, without choosing the language
     * @param {string} lang - Language code (e.g., 'en', 'fr')
     * @returns {Promise} - Resolves when language is loaded
     */
    loadLanguage(lang) {
        this.loadingPromises[lang] ??= this.fetchLanguage(lang).catch(error => {
            console.error(`Error loading language ${lang}:`, error);
            delete this.loadingPromises[lang]; // the next call tries again
            throw error;
        });
        return this.loadingPromises[lang];
    }

    async fetchLanguage(lang) {
        // The code may come from localStorage: fetch only what the app offers
        const code = this.getAvailableLanguages().find(language => language.code === lang)?.code;
        if (!code) throw new Error(`Unknown language: ${lang}`);
        const response = await fetch(`./locales/${code}.json`);
        if (!response.ok) throw new Error(`Failed to load language: ${lang}`);
        this.translations[code] = await response.json();
    }

    /**
     * Set language (load if needed and update current language)
     * @param {string} lang - Language code
     * @returns {Promise} - Resolves when language is loaded and set. When it
     *   cannot be loaded, the current language stays.
     */
    setLanguage(lang) {
        return this.loadLanguageWithFallback(lang);
    }

    /**
     * Translate a key
     * @param {string} key - Translation key (dot-notation, e.g., 'app.title')
     * @param {Object} params - Optional parameters for interpolation
     * @returns {string} - Translated string
     */
    t(key, params = {}) {
        // Try current language
        let translation = this.getNestedValue(this.translations[this.currentLang], key);

        // Fallback to default language
        if (translation === undefined && this.currentLang !== this.fallbackLang) {
            translation = this.getNestedValue(this.translations[this.fallbackLang], key);
        }

        // Return key if no translation found
        if (translation === undefined) {
            if (!this.reportedMissing.has(key)) {
                this.reportedMissing.add(key);
                console.warn(`Translation missing for key: ${key}`);
            }
            return key;
        }

        // Handle object returns (for structured data like mode/progression objects)
        if (typeof translation === 'object' && translation !== null) {
            return translation;
        }

        // Interpolate parameters
        return this.interpolate(translation, params);
    }

    /**
     * Read a key from English specifically, regardless of the active language.
     * The MPC export name (modules/mpcNaming.js) is canonical English always
     * (see docs/mpc-export-specification.md D2) - a mixed-language collection
     * would split one genre into two menu headings on the device. English is
     * always resident: loadLanguageWithFallback() preloads it as the fallback
     * for every other language, and it is the constructor's own default.
     *
     * @param {string} key - Translation key (dot-notation)
     * @returns {string|undefined} The English value, or undefined if absent
     */
    tEnglish(key) {
        return this.getNestedValue(this.translations[this.fallbackLang], key);
    }

    /**
     * Does a key resolve, in the current language or in English?
     * Lets callers probe several candidate keys without logging a miss for each
     * speculative attempt.
     *
     * @param {string} key - Translation key (dot-notation)
     * @returns {boolean} True if the key resolves
     */
    has(key) {
        return this.getNestedValue(this.translations[this.currentLang], key) !== undefined ||
               this.getNestedValue(this.translations[this.fallbackLang], key) !== undefined;
    }

    /**
     * Get nested value from object using dot notation
     * @param {Object} obj - Object to search
     * @param {string} path - Dot-notation path
     * @returns {*} - Value at path or undefined
     */
    getNestedValue(obj, path) {
        if (!obj) return undefined;
        return path.split('.').reduce((current, key) => current?.[key], obj);
    }

    /**
     * Replace {{param}} placeholders in string
     * @param {string} str - String with placeholders
     * @param {Object} params - Parameter values
     * @returns {string} - Interpolated string
     */
    interpolate(str, params) {
        if (typeof str !== 'string') return str;
        return str.replaceAll(/\{\{(\w+)\}\}/g, (_, key) => params[key] ?? `{{${key}}}`);
    }

    /**
     * Get saved language from localStorage
     * @returns {string|null} - Saved language code or null
     */
    getSavedLanguage() {
        try {
            return localStorage.getItem('appLanguage');
        } catch (error) {
            console.warn('localStorage not available:', error);
            return null;
        }
    }

    /**
     * Save language to localStorage and update HTML lang attribute
     * @param {string} lang - Language code
     */
    saveLanguage(lang) {
        try {
            localStorage.setItem('appLanguage', lang);
        } catch (error) {
            console.warn('Could not save language preference:', error);
        }
        document.documentElement.lang = lang;
    }

    /**
     * Get current language
     * @returns {string} - Current language code
     */
    getCurrentLanguage() {
        return this.currentLang;
    }

    /**
     * Get list of available languages
     * @returns {Array<Object>} - Array of {code, name} objects
     */
    getAvailableLanguages() {
        return [
            { code: 'en', name: '🇬🇧 English' },
            { code: 'fr', name: '🇫🇷 Français' },
            { code: 'es', name: '🇪🇸 Español' },
            { code: 'de', name: '🇩🇪 Deutsch' },
            { code: 'pt', name: '🇧🇷 Português' },
            { code: 'it', name: '🇮🇹 Italiano' }
        ];
    }

    /**
     * Load the saved language, else the browser's if the app has it, else
     * English - and English when that one cannot be loaded.
     * @returns {Promise} Resolves once a language is usable
     */
    async start() {
        const isOffered = code => this.getAvailableLanguages().some(language => language.code === code);
        const wanted = [this.getSavedLanguage(), navigator.language?.split('-')[0]].find(isOffered) || this.fallbackLang;
        try {
            await this.loadLanguageWithFallback(wanted);
        } catch (error) {
            console.error('Failed to load initial language:', error);
        }
    }

    /**
     * Check if a language is loaded
     * @param {string} lang - Language code
     * @returns {boolean} - True if loaded
     */
    isLanguageLoaded(lang) {
        return !!this.translations[lang];
    }
}

// Create singleton instance
export const i18n = new I18n();
