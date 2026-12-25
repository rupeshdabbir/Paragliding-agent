import { useState, useCallback } from 'react';
import {
    PROFILE_OPTIONS,
    getDefaultProfile,
    isProfileComplete,
    formatProfileSummary,
    buildPilotProfilePromptBlock,
    profileCacheKey,
} from '../../../shared/pilotProfile.js';

const STORAGE_KEY = 'skypilot_pilot_profile';

export {
    PROFILE_OPTIONS,
    getDefaultProfile,
    isProfileComplete,
    formatProfileSummary,
    profileCacheKey,
};

export const buildProfilePromptBlock = buildPilotProfilePromptBlock;

export function usePilotProfile() {
    const [profile, setProfile] = useState(() => {
        try {
            const stored = localStorage.getItem(STORAGE_KEY);
            if (stored) {
                const parsed = JSON.parse(stored);
                // Migrate legacy string flyingStyle to array
                if (parsed.flyingStyle && !Array.isArray(parsed.flyingStyle)) {
                    parsed.flyingStyle = [parsed.flyingStyle];
                } else if (!parsed.flyingStyle) {
                    parsed.flyingStyle = [];
                }
                return parsed;
            }
            return getDefaultProfile();
        } catch {
            return getDefaultProfile();
        }
    });

    const saveProfile = useCallback((newProfile) => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(newProfile));
        setProfile(newProfile);
    }, []);

    const clearProfile = useCallback(() => {
        localStorage.removeItem(STORAGE_KEY);
        setProfile(getDefaultProfile());
    }, []);

    return {
        profile,
        saveProfile,
        clearProfile,
        hasProfile: isProfileComplete(profile),
        summary: formatProfileSummary(profile),
    };
}
