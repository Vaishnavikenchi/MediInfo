import React, { useState, useRef, useEffect } from 'react';
import { Volume2, VolumeX, Square, Loader } from 'lucide-react';
import { useLanguage, LANGUAGES } from '../context/LanguageContext';
import toast from 'react-hot-toast';

/**
 * VoiceAssistant component — reads medicine info aloud using SpeechSynthesis and Translation Fallbacks.
 * @param {Object} medicine - Firestore medicine object
 */
export default function VoiceAssistant({ medicine }) {
  const { language, currentLang } = useLanguage();
  const [speaking, setSpeaking] = useState(false);
  const [loading, setLoading] = useState(false);
  const audioQueueRef = useRef([]);
  const currentAudioRef = useRef(null);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  // Stop voice if language changes mid-speech
  useEffect(() => {
    if (speaking) stopSpeaking();
  }, [language]);

  async function translateText(text, targetLang) {
    if (!text || targetLang === 'en') return text;
    try {
      // Use MyMemory free API for translation
      const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|${targetLang}`);
      const data = await res.json();
      if (data && data.responseData && data.responseData.translatedText) {
        if (!data.responseData.translatedText.includes('MYMEMORY')) {
           return data.responseData.translatedText;
        }
      }
    } catch(e) { console.error('Translation failed', e); }
    return text;
  }

  async function buildScript() {
    if (!medicine) return '';
    const name = medicine.name || 'Unknown Medicine';
    const dosage = medicine.dosage ? `Dosage is ${medicine.dosage}.` : '';
    
    // Attempt to get native fields first, fallback to English
    // If the database has actual Hindi text, we use it directly, else we translate the English one
    let usage = medicine[`usageInstructions_${language}`] || medicine.usageInstructions_en || medicine.usageInstructions || '';
    let precautions = medicine[`precautions_${language}`] || medicine.precautions_en || medicine.precautions || '';
    let explanation = medicine[`simpleExplanation_${language}`] || medicine.simpleExplanation_en || medicine.simpleExplanation || '';

    // If language is not English and the text we grabbed is actually the English fallback, translate it dynamically!
    if (language !== 'en') {
      // Basic check: if the text only contains ASCII, it's likely English fallback and needs translation
      const isAscii = (str) => /^[\x00-\x7F]*$/.test(str);
      
      if (usage && isAscii(usage)) usage = await translateText(usage, language);
      if (precautions && isAscii(precautions)) precautions = await translateText(precautions, language);
      if (explanation && isAscii(explanation)) explanation = await translateText(explanation, language);
    }

    if (language === 'hi') {
      return `दवाई का नाम: ${name}. ` +
        (dosage ? `खुराक: ${medicine.dosage}. ` : '') +
        (usage ? `उपयोग: ${usage}. ` : '') +
        (precautions ? `सावधानियाँ: ${precautions}. ` : '') +
        (explanation ? `सरल जानकारी: ${explanation}.` : '');
    }
    if (language === 'mr') {
      return `औषधाचे नाव: ${name}. ` +
        (dosage ? `डोस: ${medicine.dosage}. ` : '') +
        (usage ? `वापर: ${usage}. ` : '') +
        (precautions ? `खबरदारी: ${precautions}. ` : '') +
        (explanation ? `सोपी माहिती: ${explanation}.` : '');
    }
    // English
    return `Medicine name: ${name}. ${dosage} ` +
      (usage ? `Usage instructions: ${usage}. ` : '') +
      (precautions ? `Precautions: ${precautions}. ` : '') +
      (explanation ? `Simple explanation: ${explanation}.` : '');
  }

  const playNextAudio = () => {
     if (audioQueueRef.current.length === 0) {
        setSpeaking(false);
        return;
     }
     const url = audioQueueRef.current.shift();
     const audio = new Audio(url);
     currentAudioRef.current = audio;
     audio.onended = playNextAudio;
     audio.onerror = () => {
         console.warn("Audio playback chunk failed, skipping to next");
         playNextAudio();
     }; 
     audio.play().catch(e => {
        console.error("Audio playback failed", e);
        playNextAudio();
     });
  }

  async function startSpeaking() {
    if (!('speechSynthesis' in window)) {
      alert('Your browser does not support voice assistant.');
      return;
    }
    
    setLoading(true);
    stopSpeaking();
    
    try {
      const script = await buildScript();
      if (!script.trim()) {
        setLoading(false);
        return;
      }

      // Check if the OS actually has a voice for this language
      let voices = window.speechSynthesis.getVoices();
      let match = voices.find(v => v.lang.toLowerCase().includes(language.toLowerCase()) || 
                                   v.name.toLowerCase().includes(language === 'hi' ? 'hindi' : language === 'mr' ? 'marathi' : 'english'));
      
      // Use native TTS if a matching voice is found OR if the language is English
      if (match || language === 'en') {
          const utterance = new SpeechSynthesisUtterance(script);
          utterance.lang = currentLang.bcp47;
          utterance.rate = 0.85;
          utterance.pitch = 1;
          utterance.volume = 1;
          if (match) utterance.voice = match;
          
          utterance.onstart = () => setSpeaking(true);
          utterance.onend = () => setSpeaking(false);
          utterance.onerror = () => setSpeaking(false);
          
          window.speechSynthesis.speak(utterance);
      } else {
          // If no Hindi/Marathi voice is installed, fallback to Google Translate TTS
          toast("Using cloud voice as native language pack is missing...", { icon: '☁️' });
          
          // Split script into chunks of ~150 chars to respect Google's limits
          // Matches a sentence ending in punctuation, or just splits by spaces if sentences are too long.
          const chunks = script.match(/[^.!?]+[.!?]+|\s*[^.!?]+$/g) || [script];
          
          const urls = chunks.map(chunk => {
             return `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${language}&q=${encodeURIComponent(chunk.trim())}`;
          });
          
          audioQueueRef.current = urls;
          setSpeaking(true);
          playNextAudio();
      }
    } catch(err) {
      console.error(err);
      toast.error("Failed to generate voice.");
    } finally {
      setLoading(false);
    }
  }

  function stopSpeaking() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (currentAudioRef.current) {
        currentAudioRef.current.pause();
        currentAudioRef.current = null;
    }
    audioQueueRef.current = [];
    setSpeaking(false);
  }

  if (!medicine) return null;

  return (
    <div className="flex items-center gap-3">
      {speaking ? (
        <button
          onClick={stopSpeaking}
          className="flex items-center gap-2 px-5 py-3 bg-red-500 hover:bg-red-600 text-white font-bold rounded-2xl shadow-lg shadow-red-500/30 transition-all duration-300 text-base"
        >
          <Square className="w-5 h-5" />
          Stop Voice
        </button>
      ) : (
        <button
          onClick={startSpeaking}
          disabled={loading}
          className={`flex items-center gap-3 px-5 py-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-bold rounded-2xl shadow-lg shadow-emerald-500/30 transition-all duration-300 text-base ${loading ? 'opacity-50 cursor-not-allowed' : 'hover:scale-105 active:scale-95'}`}
        >
          {loading ? <Loader className="w-5 h-5 animate-spin" /> : <Volume2 className="w-5 h-5" />}
          {loading ? 'Translating…' : '🔊 Listen'}
        </button>
      )}
      {speaking && (
        <div className="flex items-center gap-1.5">
          {[0, 1, 2, 3].map(i => (
            <div
              key={i}
              className="w-1.5 bg-emerald-500 rounded-full animate-bounce"
              style={{ height: `${8 + Math.random() * 16}px`, animationDelay: `${i * 0.1}s` }}
            />
          ))}
          <span className="text-sm text-emerald-600 dark:text-emerald-400 font-medium ml-1">Speaking…</span>
        </div>
      )}
    </div>
  );
}
