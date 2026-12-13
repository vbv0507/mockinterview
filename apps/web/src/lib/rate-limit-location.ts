const CONSENT_STORAGE_KEY = "interview-coach.location-rate-limit-consent";

export const LOCATION_RATE_LIMIT_NOTICE =
  "Your browser sends location coordinates to this app's API for rate limiting. The API rounds them to a roughly 100 m area and keeps that area in memory for up to 10 minutes; it is not written to persistent storage or sent to Gemini. Your API host or network provider may process the request. Location access is required for Gemini-backed interview actions.";

export function hasLocationRateLimitConsent(): boolean {
  try {
    return sessionStorage.getItem(CONSENT_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveLocationRateLimitConsent(consented: boolean): void {
  try {
    if (consented) {
      sessionStorage.setItem(CONSENT_STORAGE_KEY, "true");
    } else {
      sessionStorage.removeItem(CONSENT_STORAGE_KEY);
    }
  } catch {
    throw new Error(
      "Your browser could not save the location permission for this tab.",
    );
  }
}

export async function getLocationRateLimitHeaders(): Promise<
  Record<string, string>
> {
  if (!hasLocationRateLimitConsent()) {
    throw new Error("Agree to the location notice before continuing.");
  }
  if (!navigator.geolocation) {
    throw new Error("Location access is not available in this browser.");
  }

  try {
    const position = await new Promise<GeolocationPosition>(
      (resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          maximumAge: 60_000,
          timeout: 15_000,
        });
      },
    );

    return {
      "X-Rate-Limit-Location": `${position.coords.latitude},${position.coords.longitude}`,
    };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "number"
    ) {
      if (error.code === 1) {
        throw new Error(
          "Location permission is required. Allow location access in your browser and try again.",
        );
      }
      if (error.code === 3) {
        throw new Error("Location lookup timed out. Please try again.");
      }
    }
    throw new Error(
      "Your browser could not determine your location. Check device location services and try again.",
    );
  }
}
