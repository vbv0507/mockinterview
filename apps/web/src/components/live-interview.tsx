"use client";

import { Link, useNavigate } from "react-router-dom";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { API_BASE_URL, getApiErrorMessage } from "@/lib/api";
import { formatCompanyResearchSummary } from "@/lib/company-research-format";
import { getGeminiApiKey } from "@/lib/gemini-api-key";
import {
  getLocationRateLimitHeaders,
  hasLocationRateLimitConsent,
  LOCATION_RATE_LIMIT_NOTICE,
  saveLocationRateLimitConsent,
} from "@/lib/rate-limit-location";
import {
  type InterviewEvaluationResponse,
  getInterviewStorageKey,
  type StoredInterviewSession,
  type TranscriptEntry,
} from "@/lib/interview-types";
import {
  getBrowserSessionSnapshot,
  getServerSessionSnapshot,
  readInterviewSession,
  subscribeToSessionStorage,
} from "@/lib/interview-storage";

type LiveStatus = "idle" | "connecting" | "live" | "ended";
type TranscriptRole = TranscriptEntry["role"];

type LiveTokenResponse = {
  token: string;
  model: string;
};

type GeminiServerMessage = {
  setupComplete?: Record<string, never>;
  error?: { message?: string };
  goAway?: unknown;
  serverContent?: {
    inputTranscription?: { text?: string; finished?: boolean };
    outputTranscription?: { text?: string; finished?: boolean };
    modelTurn?: {
      parts?: Array<{ inlineData?: { data?: string }; text?: string }>;
    };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
};

const LIVE_WEBSOCKET_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
const INPUT_SAMPLE_RATE = 16_000;
const OUTPUT_SAMPLE_RATE = 24_000;

export function LiveInterview({ interviewId }: { interviewId: string }) {
  const navigate = useNavigate();
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [currentUserText, setCurrentUserText] = useState("");
  const [currentInterviewerText, setCurrentInterviewerText] = useState("");
  const [status, setStatus] = useState<LiveStatus>("idle");
  const [isMicrophoneMuted, setIsMicrophoneMuted] = useState(false);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [timeLimitReached, setTimeLimitReached] = useState(false);
  const [timePromptDismissed, setTimePromptDismissed] = useState(false);
  const [error, setError] = useState("");
  const [hasLocationConsent, setHasLocationConsent] = useState(
    hasLocationRateLimitConsent,
  );

  const storageKey = getInterviewStorageKey(interviewId);
  const getSessionSnapshot = useCallback(
    () => getBrowserSessionSnapshot(storageKey),
    [storageKey],
  );
  const savedSession = useSyncExternalStore(
    subscribeToSessionStorage,
    getSessionSnapshot,
    getServerSessionSnapshot,
  );
  const sessionState = useMemo(
    () => readInterviewSession(savedSession, interviewId),
    [savedSession, interviewId],
  );
  const session = sessionState.session;
  const loadError = sessionState.error;
  const sessionRef = useRef<StoredInterviewSession | null>(null);
  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const websocketRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const captureNodeRef = useRef<AudioWorkletNode | null>(null);
  const muteGainRef = useRef<GainNode | null>(null);
  const inputTextRef = useRef("");
  const outputTextRef = useRef("");
  const playbackSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlaybackTimeRef = useRef(0);
  const endingRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);

  function saveTranscript(role: TranscriptRole, text: string) {
    const cleanText = text.trim();
    if (!cleanText) return;

    const entry: TranscriptEntry = {
      role,
      text: cleanText,
      created_at: new Date().toISOString(),
    };
    const updatedTranscript = [...transcriptRef.current, entry];
    transcriptRef.current = updatedTranscript;
    setTranscript(updatedTranscript);

    const currentSession = sessionRef.current;
    if (currentSession) {
      const updatedSession = {
        ...currentSession,
        transcript: updatedTranscript,
      };
      sessionRef.current = updatedSession;
      try {
        localStorage.setItem(
          getInterviewStorageKey(interviewId),
          JSON.stringify(updatedSession),
        );
      } catch {
        setError("The transcript could not be saved in this browser.");
      }
    }
  }

  function receiveTranscription(
    role: TranscriptRole,
    text: string,
    finished: boolean,
  ) {
    if (!text && !finished) return;

    const textRef = role === "you" ? inputTextRef : outputTextRef;
    const setLiveText =
      role === "you" ? setCurrentUserText : setCurrentInterviewerText;
    textRef.current += text;
    setLiveText(textRef.current);

    if (finished) {
      saveTranscript(role, textRef.current);
      textRef.current = "";
      setLiveText("");
    }
  }

  function flushTranscriptions() {
    saveTranscript("you", inputTextRef.current);
    saveTranscript("interviewer", outputTextRef.current);
    inputTextRef.current = "";
    outputTextRef.current = "";
    setCurrentUserText("");
    setCurrentInterviewerText("");
  }

  const stopPlayback = useCallback(() => {
    for (const source of playbackSourcesRef.current) {
      source.stop();
    }
    playbackSourcesRef.current.clear();
    nextPlaybackTimeRef.current = 0;
  }, []);

  const cleanupMedia = useCallback(() => {
    captureNodeRef.current?.port.close();
    captureNodeRef.current?.disconnect();
    sourceRef.current?.disconnect();
    muteGainRef.current?.disconnect();
    captureNodeRef.current = null;
    sourceRef.current = null;
    muteGainRef.current = null;

    const stream = streamRef.current;
    stream?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;

    const websocket = websocketRef.current;
    if (
      websocket &&
      websocket.readyState !== WebSocket.CLOSED &&
      websocket.readyState !== WebSocket.CLOSING
    ) {
      websocket.close(1000, "Interview ended");
    }
    websocketRef.current = null;

    stopPlayback();
    const audioContext = audioContextRef.current;
    audioContextRef.current = null;
    if (audioContext && audioContext.state !== "closed") {
      void audioContext.close().catch((closeError: unknown) => {
        console.error("Could not close the interview audio context.", closeError);
      });
    }
  }, [stopPlayback]);

  useEffect(() => {
    return () => {
      endingRef.current = true;
      cleanupMedia();
    };
  }, [cleanupMedia]);

  function playAudioChunk(base64Audio: string) {
    const audioContext = audioContextRef.current;
    if (!audioContext || audioContext.state === "closed") return;

    const binary = window.atob(base64Audio);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }

    const sampleCount = Math.floor(bytes.length / 2);
    if (sampleCount === 0) return;

    const dataView = new DataView(bytes.buffer);
    const samples = new Float32Array(sampleCount);
    for (let index = 0; index < sampleCount; index += 1) {
      samples[index] = dataView.getInt16(index * 2, true) / 32768;
    }

    const audioBuffer = audioContext.createBuffer(
      1,
      sampleCount,
      OUTPUT_SAMPLE_RATE,
    );
    audioBuffer.copyToChannel(samples, 0);

    const source = audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(audioContext.destination);
    const startAt = Math.max(audioContext.currentTime, nextPlaybackTimeRef.current);
    source.start(startAt);
    nextPlaybackTimeRef.current = startAt + audioBuffer.duration;
    playbackSourcesRef.current.add(source);
    source.onended = () => playbackSourcesRef.current.delete(source);
  }

  function handleServerMessage(message: GeminiServerMessage) {
    if (message.goAway) {
      setError("Gemini is ending this voice session. End the interview and restart if needed.");
      setStatus("idle");
      cleanupMedia();
      return;
    }

    const content = message.serverContent;
    if (!content) return;

    if (content.inputTranscription) {
      receiveTranscription(
        "you",
        content.inputTranscription.text ?? "",
        content.inputTranscription.finished ?? false,
      );
    }
    if (content.outputTranscription) {
      receiveTranscription(
        "interviewer",
        content.outputTranscription.text ?? "",
        content.outputTranscription.finished ?? false,
      );
    }

    for (const part of content.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) playAudioChunk(part.inlineData.data);
    }

    if (content.interrupted) stopPlayback();
    if (content.turnComplete) flushTranscriptions();
  }

  function makeSystemInstruction(currentSession: StoredInterviewSession): string {
    const questionPlan = currentSession.plan.questions
      .map((question, index) => {
        const resumeEvidence = question.resume_evidence
          ? `Resume/JD evidence: ${question.resume_evidence}`
          : "";
        const researchEvidence = (
          question.company_research_source_indices ?? []
        )
          .map((sourceIndex) => {
            const source =
              currentSession.company_research?.sources[sourceIndex - 1];
            return source
              ? `Public report source [${sourceIndex}]: ${source.title} (${source.url})`
              : "";
          })
          .filter(Boolean)
          .join("\n");
        return [
          `${index + 1}. ${question.question}`,
          `Focus: ${question.focus}`,
          resumeEvidence,
          researchEvidence,
        ]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n");
    const companyResearch = currentSession.company_research
      ? `Public, anecdotal interview reports for ${currentSession.company_name || "this company"}:\n${formatCompanyResearchSummary(currentSession.company_research.summary)}\nTreat these reports as unverified, possibly outdated context; never present them as official company policy or as guaranteed questions.`
      : "No company-specific public interview research was requested.";

    return `You are a realistic, supportive-but-challenging mock interviewer speaking English.
Use spoken audio and ask one question at a time. Begin with a very brief greeting, then ask the first planned primary question. Do not replace it with a generic interview question.
Ask the planned primary questions in their listed order and do not skip them. After each answer, ask at least one specific follow-up grounded in what the candidate actually said. Probe reasoning, implementation, trade-offs, edge cases, complexity, testing, or impact; if the answer is vague, ask for a concrete example. Then return to the next planned primary question.
Give the candidate time to think. A pause does not mean they have finished; wait until their speech has clearly ended before responding, and do not interrupt a mid-answer pause.
Keep the interview centered on the target role, job description, and planned company-specific topics. Prioritize relevant reported interview themes over unrelated technologies the candidate mentions; briefly acknowledge unrelated topics and return to the role.
Use the supplied resume/JD evidence and company-report source references to ground questions; never invent employers, projects, technologies, or achievements. Do not reveal the focus labels, evidence notes, or citations aloud.
Use public reports to guide role-specific questions, but do not read citation numbers aloud or present anecdotal reports as official company policy.
There is no fixed question limit. Continue through the roadmap and relevant follow-ups naturally for the selected duration. The app will ask the candidate whether to finish when time is reached; do not end early just because the roadmap list is complete.
Do not give answers, scores, or feedback during the interview. If the candidate asks to stop, politely conclude.
Keep acknowledgments brief and neutral; avoid generic praise, repeating the answer back, or giving away the evaluation.

Role: ${currentSession.plan.role_title}
Role summary: ${currentSession.plan.role_summary}
Optional job description: ${currentSession.job_description || "Not provided."}
Company: ${currentSession.company_name || "Not provided."}
Selected duration: ${currentSession.duration_minutes} minutes.

Company interview research:
${companyResearch}

Planned questions:
${questionPlan}`;
  }

  function openLiveConnection(
    token: string,
    model: string,
    systemInstruction: string,
  ): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const websocket = new WebSocket(
        `${LIVE_WEBSOCKET_URL}?access_token=${encodeURIComponent(token)}`,
      );
      websocketRef.current = websocket;
      let isConnected = false;
      const timeoutId = window.setTimeout(() => {
        if (!isConnected) {
          websocket.close();
          reject(new Error("Gemini voice setup timed out. Please try again."));
        }
      }, 20_000);

      websocket.onopen = () => {
        websocket.send(
          JSON.stringify({
            setup: {
              model: `models/${model}`,
              generationConfig: { responseModalities: ["AUDIO"] },
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
                  silenceDurationMs: 6000,
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: { parts: [{ text: systemInstruction }] },
            },
          }),
        );
      };

      websocket.onmessage = async (event: MessageEvent) => {
        try {
          const rawMessage =
            typeof event.data === "string"
              ? event.data
              : event.data instanceof Blob
                ? await event.data.text()
                : new TextDecoder().decode(event.data as ArrayBuffer);
          const message = JSON.parse(rawMessage) as GeminiServerMessage;

          if (message.error) {
            const messageText =
              message.error.message || "Gemini could not start the voice session.";
            if (!isConnected) {
              window.clearTimeout(timeoutId);
              reject(new Error(messageText));
            } else {
              setError(messageText);
              setStatus("idle");
              cleanupMedia();
            }
            return;
          }

          if (message.setupComplete) {
            isConnected = true;
            window.clearTimeout(timeoutId);
            resolve(websocket);
            return;
          }

          if (isConnected) handleServerMessage(message);
        } catch (messageError) {
          if (!isConnected) {
            window.clearTimeout(timeoutId);
            reject(
              messageError instanceof Error
                ? messageError
                : new Error("Gemini returned an unreadable voice response."),
            );
          } else {
            setError("A voice response could not be read.");
          }
        }
      };

      websocket.onerror = () => {
        if (!isConnected) {
          window.clearTimeout(timeoutId);
          reject(new Error("Could not connect to Gemini Live. Check your API key and network."));
        } else {
          setError("The voice connection encountered a network error.");
        }
      };

      websocket.onclose = (event) => {
        window.clearTimeout(timeoutId);
        if (!isConnected) {
          reject(
            new Error(
              event.reason || "Gemini closed the connection before setup completed.",
            ),
          );
        } else if (!endingRef.current) {
          setStatus("idle");
          setError("The Gemini voice connection closed. You can try reconnecting.");
          cleanupMedia();
        }
      };
    });
  }

  function startMicrophone(stream: MediaStream, audioContext: AudioContext) {
    const websocket = websocketRef.current;
    if (!websocket) throw new Error("The Gemini voice connection is missing.");

    const source = audioContext.createMediaStreamSource(stream);
    const captureNode = new AudioWorkletNode(
      audioContext,
      "microphone-capture-processor",
    );
    const muteGain = audioContext.createGain();
    muteGain.gain.value = 0;

    captureNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (websocket.readyState !== WebSocket.OPEN) return;
      const pcmData = convertToPcm16(event.data, audioContext.sampleRate);
      websocket.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: arrayBufferToBase64(pcmData),
              mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}`,
            },
          },
        }),
      );
    };

    source.connect(captureNode);
    captureNode.connect(muteGain);
    muteGain.connect(audioContext.destination);
    sourceRef.current = source;
    captureNodeRef.current = captureNode;
    muteGainRef.current = muteGain;
  }

  async function startInterview() {
    if (!session || session.report) return;
    if (!hasLocationConsent) {
      setError("Agree to the location notice before starting the interview.");
      return;
    }

    sessionRef.current = session;
    transcriptRef.current = session.transcript ?? [];
    setTranscript(transcriptRef.current);
    setError("");
    setIsEvaluating(false);
    setStatus("connecting");
    endingRef.current = false;

    try {
      const locationHeaders = await getLocationRateLimitHeaders();
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone access is not available in this browser.");
      }

      const audioContext = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });
      audioContextRef.current = audioContext;
      const audioResume = audioContext.resume();
      const microphoneRequest = navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      }).then((stream) => {
        streamRef.current = stream;
        return stream;
      });
      const [stream] = await Promise.all([
        microphoneRequest,
        audioResume,
      ]);
      if (audioContext.sampleRate !== INPUT_SAMPLE_RATE) {
        throw new Error(
          "This browser cannot provide the audio format required for the voice interview.",
        );
      }
      await audioContext.audioWorklet.addModule("/audio/capture-worklet.js");

      const tokenResponse = await fetch(
        `${API_BASE_URL}/api/v1/interviews/live-token`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...locationHeaders },
          body: JSON.stringify({ api_key: getGeminiApiKey() || null }),
        },
      );
      const tokenBody = (await tokenResponse.json()) as
        | LiveTokenResponse
        | { detail?: unknown };
      if (!tokenResponse.ok) {
        throw new Error(
          getApiErrorMessage(
            tokenBody,
            "Could not create a Gemini voice session.",
          ),
        );
      }
      if (!("token" in tokenBody) || !("model" in tokenBody)) {
        throw new Error("The API returned an invalid voice-session response.");
      }

      const websocket = await openLiveConnection(
        tokenBody.token,
        tokenBody.model,
        makeSystemInstruction(session),
      );
      startMicrophone(stream, audioContext);
      const startedAt = new Date().toISOString();
      startedAtRef.current = Date.parse(startedAt);
      const startedSession = {
        ...session,
        started_at: startedAt,
        elapsed_seconds: 0,
      };
      sessionRef.current = startedSession;
      try {
        localStorage.setItem(
          getInterviewStorageKey(interviewId),
          JSON.stringify(startedSession),
        );
      } catch {
        throw new Error(
          "The interview start time could not be saved in this browser.",
        );
      }
      setElapsedSeconds(0);
      setTimeLimitReached(false);
      setTimePromptDismissed(false);
      setStatus("live");
      websocket.send(
        JSON.stringify({
          realtimeInput: {
            text: `Begin now. Greet me very briefly and ask this first planned primary question exactly: ${session.plan.questions[0].question}`,
          },
        }),
      );
    } catch (startError) {
      setError(
        startError instanceof Error
          ? startError.message
          : "The voice interview could not be started.",
      );
      setStatus("idle");
      endingRef.current = true;
      cleanupMedia();
    }
  }

  function toggleMicrophone() {
    const audioTrack = streamRef.current?.getAudioTracks()[0];
    if (!audioTrack) return;
    audioTrack.enabled = !audioTrack.enabled;
    setIsMicrophoneMuted(!audioTrack.enabled);
  }

  async function generateReport() {
    const currentSession = sessionRef.current ?? session;
    if (!currentSession) return;
    if (!hasLocationConsent) {
      setError("Agree to the location notice before creating your report.");
      return;
    }

    if (!sessionRef.current) sessionRef.current = currentSession;
    if (transcriptRef.current.length === 0) {
      transcriptRef.current = currentSession.transcript ?? [];
    }

    setError("");
    setIsEvaluating(true);
    try {
      const locationHeaders = await getLocationRateLimitHeaders();
      const response = await fetch(`${API_BASE_URL}/api/v1/interviews/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...locationHeaders },
        body: JSON.stringify({
          plan: currentSession.plan,
          job_description: currentSession.job_description,
          duration_minutes: currentSession.duration_minutes,
          elapsed_seconds: currentSession.elapsed_seconds,
          api_key: getGeminiApiKey() || null,
          transcript: transcriptRef.current.map(({ role, text }) => ({
            role,
            text,
          })),
        }),
      });
      const body = (await response.json()) as
        | InterviewEvaluationResponse
        | { detail?: string };

      if (!response.ok) {
        const detail = "detail" in body ? body.detail : undefined;
        throw new Error(detail || "Your interview report could not be created.");
      }
      if (!("report" in body)) {
        throw new Error("The evaluator returned an unexpected response.");
      }

      const updatedSession = {
        ...currentSession,
        transcript: transcriptRef.current,
        report: body.report,
      };
      sessionRef.current = updatedSession;
      try {
        localStorage.setItem(
          getInterviewStorageKey(interviewId),
          JSON.stringify(updatedSession),
        );
      } catch {
        throw new Error("The report could not be saved in this browser.");
      }
      navigate(`/results/${interviewId}`);
    } catch (evaluationError) {
      setError(
        evaluationError instanceof Error
          ? evaluationError.message
          : "Your interview report could not be created.",
      );
    } finally {
      setIsEvaluating(false);
    }
  }

  async function endInterview() {
    endingRef.current = true;
    flushTranscriptions();
    cleanupMedia();
    setIsMicrophoneMuted(false);
    const currentSession = sessionRef.current ?? session;
    const elapsed = startedAtRef.current
      ? Math.floor((Date.now() - startedAtRef.current) / 1000)
      : elapsedSeconds;
    setElapsedSeconds(elapsed);
    if (currentSession) {
      const endedSession = {
        ...currentSession,
        elapsed_seconds: elapsed,
      };
      sessionRef.current = endedSession;
      try {
        localStorage.setItem(
          getInterviewStorageKey(interviewId),
          JSON.stringify(endedSession),
        );
      } catch {
        setError("The interview transcript could not be saved in this browser.");
      }
    }
    setStatus("ended");
    await generateReport();
  }

  useEffect(() => {
    if (status !== "live" || startedAtRef.current === null || !session) return;

    const startedAt = startedAtRef.current;
    const updateElapsed = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setElapsedSeconds(elapsed);
      if (elapsed >= session.duration_minutes * 60) {
        setTimeLimitReached(true);
      }
    };

    const intervalId = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(intervalId);
  }, [status, session]);

  if (loadError) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-semibold">Interview session unavailable</h1>
        <p className="mt-3 text-sm leading-6 text-[#6e6e73]">{loadError}</p>
        <Link
          className="mt-6 rounded-full bg-[#0071e3] px-5 py-3 text-sm font-semibold text-white"
          to="/"
        >
          Return to setup
        </Link>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center text-sm text-[#6e6e73]">
        Loading interview…
      </main>
    );
  }

  if (session.report) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-semibold">Your feedback is ready</h1>
        <p className="mt-3 text-sm leading-6 text-[#6e6e73]">
          The report for {session.plan.role_title} is saved on this browser.
        </p>
        <Link
          className="mt-6 rounded-full bg-[#0071e3] px-5 py-3 text-sm font-semibold text-white"
          to={`/results/${interviewId}`}
        >
          View report
        </Link>
      </main>
    );
  }

  const isLive = status === "live";
  const isConnecting = status === "connecting";
  const selectedDurationSeconds = session.duration_minutes * 60;
  const timerValue = timeLimitReached
    ? elapsedSeconds - selectedDurationSeconds
    : selectedDurationSeconds - elapsedSeconds;
  const timerLabel = `${timeLimitReached ? "Overtime" : "Time remaining"} ${String(
    Math.floor(Math.abs(timerValue) / 60),
  ).padStart(2, "0")}:${String(Math.abs(timerValue) % 60).padStart(2, "0")}`;

  return (
    <main className="mx-auto min-h-screen w-full max-w-5xl px-5 pb-10 pt-5 sm:px-8 sm:pt-8">
      <header className="flex items-center justify-between">
        <Link className="flex items-center gap-2.5" to="/">
          <span className="flex size-9 items-center justify-center rounded-xl bg-[#1d1d1f] text-sm font-semibold text-white">
            i
          </span>
          <span className="text-sm font-semibold tracking-tight">
            Interview Coach
          </span>
        </Link>
        <span className="rounded-full border border-black/5 bg-white/70 px-3 py-1.5 text-xs font-medium text-[#6e6e73]">
          {session.plan.role_title}
        </span>
      </header>

      <section className="mx-auto mt-10 max-w-3xl text-center sm:mt-14">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#0071e3]">
          Mock interview
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.04em] sm:text-5xl">
          {status === "ended" ? "Session complete." : "Take a breath. You’ve got this."}
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-[#6e6e73] sm:text-base">
          {status === "ended"
            ? isEvaluating
              ? "Reviewing your answers and preparing honest, evidence-based feedback."
              : error
                ? "Your transcript is saved on this browser, but the report could not be created yet."
                : "Your transcript is saved on this browser. Generate feedback when you're ready."
            : `${session.duration_minutes} minute interview. Explore your plan, with follow-ups and relevant technology questions.`}
        </p>
      </section>

      {isLive && (
        <div
          aria-live="polite"
          className={`mx-auto mt-5 w-fit rounded-full px-4 py-2 text-sm font-semibold ${
            timeLimitReached
              ? "bg-[#fff4dd] text-[#855b00]"
              : "bg-white text-[#1d1d1f] shadow-sm"
          }`}
        >
          {timerLabel}
        </div>
      )}

      <div className="mx-auto mt-8 grid max-w-4xl gap-5 lg:grid-cols-[1.3fr_0.7fr]">
        <section className="rounded-[28px] border border-black/[0.04] bg-white p-5 shadow-[0_12px_40px_rgba(0,0,0,0.045)] sm:p-8">
          <div
            aria-live="polite"
            className="flex min-h-64 flex-col items-center justify-center rounded-2xl bg-[#f5f5f7] px-5 py-8 text-center"
          >
            <div
              className={`mb-5 flex size-20 items-center justify-center rounded-full transition ${
                isLive
                  ? "bg-[#dcecff] text-[#0071e3] shadow-[0_0_0_12px_rgba(0,113,227,0.07)]"
                  : "bg-white text-[#6e6e73] shadow-sm"
              }`}
            >
              <MicrophoneIcon />
            </div>
            <p className="text-base font-semibold">
              {isConnecting
                ? "Connecting your voice session…"
                : isLive
                  ? "The interviewer is listening"
                  : status === "ended"
                    ? "Your microphone is off"
                    : "Ready when you are"}
            </p>
            <p className="mt-1.5 max-w-sm text-sm leading-6 text-[#6e6e73]">
              {isConnecting
                ? "Allow microphone access if your browser asks."
                : isLive
                  ? "Speak at your normal pace. The interviewer will respond out loud."
                  : status === "ended"
                    ? "You can review the conversation below."
                    : `${session.duration_minutes} minutes for planned questions, follow-ups, and relevant technology questions.`}
            </p>
          </div>

          {error && (
            <p
              aria-live="polite"
              className="mt-4 rounded-xl bg-[#fff2f0] px-4 py-3 text-sm text-[#b42318]"
              role="alert"
            >
              {error}
            </p>
          )}

          {status !== "live" && status !== "connecting" && (
            <label className="mt-5 flex cursor-pointer gap-3 rounded-xl bg-[#f5f5f7] p-4 text-xs leading-5 text-[#55555a]">
              <input
                checked={hasLocationConsent}
                className="mt-1 size-4 shrink-0 accent-[#0071e3]"
                disabled={isEvaluating}
                onChange={(event) => {
                  const consented = event.target.checked;
                  try {
                    saveLocationRateLimitConsent(consented);
                    setHasLocationConsent(consented);
                    setError("");
                  } catch (consentError) {
                    setError(
                      consentError instanceof Error
                        ? consentError.message
                        : "Could not save your location permission.",
                    );
                  }
                }}
                type="checkbox"
              />
              <span>
                I agree to provide location for rate limiting.{" "}
                {LOCATION_RATE_LIMIT_NOTICE}
              </span>
            </label>
          )}

          {status !== "ended" && (
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              {!isLive && (
                <button
                  className="flex min-h-12 min-w-44 items-center justify-center gap-2 rounded-full bg-[#0071e3] px-6 text-sm font-semibold text-white transition hover:bg-[#0077ed] disabled:cursor-not-allowed disabled:bg-[#a8c9ef]"
                  disabled={isConnecting}
                  onClick={startInterview}
                  type="button"
                >
                  {isConnecting ? "Connecting…" : "Start interview"}
                </button>
              )}
              {isLive && (
                <>
                  <button
                    aria-pressed={isMicrophoneMuted}
                    className="flex min-h-12 items-center justify-center gap-2 rounded-full border border-black/10 bg-white px-5 text-sm font-semibold transition hover:bg-[#f5f5f7]"
                    onClick={toggleMicrophone}
                    type="button"
                  >
                    {isMicrophoneMuted ? "Unmute microphone" : "Mute microphone"}
                  </button>
                  <button
                    className="min-h-12 rounded-full bg-[#1d1d1f] px-6 text-sm font-semibold text-white transition hover:bg-black"
                    onClick={endInterview}
                    type="button"
                  >
                    End interview
                  </button>
                </>
              )}
            </div>
          )}

          {isLive && timeLimitReached && !timePromptDismissed && (
            <div
              aria-labelledby="time-limit-title"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-5"
              role="dialog"
            >
              <section className="w-full max-w-md rounded-[28px] bg-white p-6 shadow-2xl sm:p-8">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#0071e3]">
                  Time reached
                </p>
                <h2
                  className="mt-2 text-2xl font-semibold"
                  id="time-limit-title"
                >
                  Would you like to finish?
                </h2>
                <p className="mt-2 text-sm leading-6 text-[#6e6e73]">
                  End now to create your report from the interview so far, or
                  continue practicing. You can also end at any time.
                </p>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                  <button
                    className="min-h-12 flex-1 rounded-full bg-[#0071e3] px-5 text-sm font-semibold text-white"
                    onClick={endInterview}
                    type="button"
                  >
                    Finish and see report
                  </button>
                  <button
                    className="min-h-12 flex-1 rounded-full border border-black/10 bg-white px-5 text-sm font-semibold"
                    onClick={() => setTimePromptDismissed(true)}
                    type="button"
                  >
                    Continue interview
                  </button>
                </div>
              </section>
            </div>
          )}

          {status === "ended" && (
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                className="min-h-12 rounded-full bg-[#0071e3] px-6 text-sm font-semibold text-white transition hover:bg-[#0077ed] disabled:cursor-wait disabled:opacity-60"
                disabled={isEvaluating}
                onClick={generateReport}
                type="button"
              >
                {isEvaluating
                  ? "Creating your report…"
                  : error
                    ? "Try feedback again"
                    : "Generate feedback"}
              </button>
              <Link
                className="flex min-h-12 items-center rounded-full border border-black/10 bg-white px-6 text-sm font-semibold transition hover:bg-[#f5f5f7]"
                to="/"
              >
                Back to setup
              </Link>
            </div>
          )}

          {status === "idle" && (
            <p className="mt-4 text-center text-xs leading-5 text-[#8a8a8e]">
              Starting will send microphone audio to Google Gemini Live. The
              interview plan, optional job description, transcript, and report
              stay in this browser; the raw resume is not saved.
            </p>
          )}

          <section aria-labelledby="transcript-title" className="mt-7">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold" id="transcript-title">
                Conversation
              </h2>
              <span className="text-xs text-[#8a8a8e]">
                {(transcript.length ? transcript : session.transcript).length}{" "}
                transcript entries
              </span>
            </div>
            <div className="mt-3 max-h-80 space-y-3 overflow-y-auto rounded-2xl border border-black/[0.06] bg-[#fbfbfd] p-4">
              {(transcript.length ? transcript : session.transcript).length === 0 &&
                !currentUserText &&
                !currentInterviewerText && (
                  <p className="py-8 text-center text-sm text-[#8a8a8e]">
                    Your conversation transcript will appear here.
                  </p>
                )}
              {(transcript.length ? transcript : session.transcript).map(
                (entry, index) => (
                <TranscriptBubble entry={entry} key={`${index}-${entry.created_at}`} />
                ),
              )}
              {currentInterviewerText && (
                <TranscriptBubble
                  entry={{
                    role: "interviewer",
                    text: currentInterviewerText,
                    created_at: "",
                  }}
                  live
                />
              )}
              {currentUserText && (
                <TranscriptBubble
                  entry={{ role: "you", text: currentUserText, created_at: "" }}
                  live
                />
              )}
            </div>
          </section>
        </section>

        <aside className="space-y-5">
          <section className="rounded-[24px] border border-black/[0.04] bg-white p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#0071e3]">
              Interview plan
            </p>
            <h2 className="mt-2 text-lg font-semibold">
              {session.plan.role_title}
            </h2>
            <p className="mt-1 text-sm leading-6 text-[#6e6e73]">
              {session.plan.role_summary}
            </p>
            <ol className="mt-4 space-y-3">
              {session.plan.questions.map((question, index) => (
                <li className="flex gap-3 text-sm" key={`${index}-${question.question}`}>
                  <span className="mt-0.5 text-xs font-semibold text-[#0071e3]">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="leading-5">{question.question}</span>
                </li>
              ))}
            </ol>
          </section>

          {session.company_research && (
            <section className="rounded-[24px] border border-[#d9e8fb] bg-[#f4f9ff] p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#0071e3]">
                Public interview experiences · anecdotal
              </p>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#4b4b50]">
                {formatCompanyResearchSummary(
                  session.company_research.summary,
                )}
              </p>
              {session.company_research.sources.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {session.company_research.sources.map((source, index) => (
                    <li key={source.url}>
                      <a
                        className="text-xs font-medium text-[#0066cc] underline underline-offset-2"
                        href={source.url}
                        rel="noreferrer"
                        target="_blank"
                      >
                        [{index + 1}] {source.title} · {source.domain}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="rounded-[24px] bg-[#1d1d1f] p-5 text-white">
            <h2 className="text-sm font-semibold">A quick reminder</h2>
            <p className="mt-2 text-xs leading-5 text-white/65">
              Take a moment to think before you answer. If you need the
              interviewer to repeat a question, just ask.
            </p>
          </section>
        </aside>
      </div>

      <footer className="mx-auto mt-7 max-w-4xl text-center text-xs text-[#8a8a8e]">
        This is practice feedback—not a real hiring decision.
      </footer>
    </main>
  );
}

function TranscriptBubble({
  entry,
  live = false,
}: {
  entry: TranscriptEntry;
  live?: boolean;
}) {
  const isYou = entry.role === "you";

  return (
    <div className={`flex ${isYou ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[90%] rounded-2xl px-4 py-3 ${
          isYou
            ? "bg-[#eaf3ff] text-[#1d1d1f]"
            : "bg-white text-[#1d1d1f] shadow-sm"
        }`}
      >
        <p className="mb-1 text-[11px] font-semibold text-[#6e6e73]">
          {isYou ? "You" : "Interviewer"}
          {live ? " · speaking" : ""}
        </p>
        <p className="whitespace-pre-wrap text-sm leading-6">{entry.text}</p>
      </div>
    </div>
  );
}

function convertToPcm16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const ratio = sampleRate / INPUT_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const buffer = new ArrayBuffer(outputLength * 2);
  const view = new DataView(buffer);

  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio;
    const leftIndex = Math.min(Math.floor(position), samples.length - 1);
    const rightIndex = Math.min(leftIndex + 1, samples.length - 1);
    const weight = position - leftIndex;
    const sample =
      samples[leftIndex] +
      (samples[rightIndex] - samples[leftIndex]) * weight;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(
      index * 2,
      clamped < 0 ? clamped * 32768 : clamped * 32767,
      true,
    );
  }

  return buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)),
    );
  }

  return window.btoa(binary);
}

function MicrophoneIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="32"
      viewBox="0 0 32 32"
      width="32"
    >
      <rect
        height="17"
        rx="7"
        stroke="currentColor"
        strokeWidth="1.7"
        width="10"
        x="11"
        y="4"
      />
      <path
        d="M7.5 15a8.5 8.5 0 0 0 17 0M16 23.5V28m-5 0h10"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}
