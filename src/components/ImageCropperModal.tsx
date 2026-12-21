import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Check, Image as ImageIcon, Loader2, RotateCcw, Upload, X, ZoomIn, ZoomOut } from 'lucide-react';
import { computeCropRect, uploadMediaFile } from '../lib/mediaUtils';

interface ImageCropperModalProps {
  open: boolean;
  mode?: 'avatar' | 'cover';
  title?: string;
  aspectRatio?: number; // 1 for avatar, 16/9 for cover
  folder?: 'avatars' | 'covers';
  ownerId?: string;
  onClose: () => void;
  onComplete?: (result: { url: string; dataUrl: string }) => void;
  onUploaded?: (uploadedUrl: string, dataUrl?: string) => void | Promise<void>;
}

export function ImageCropperModal({
  open,
  mode,
  title: titleProp,
  aspectRatio: aspectRatioProp,
  folder: folderProp,
  ownerId,
  onClose,
  onComplete,
  onUploaded,
}: ImageCropperModalProps) {
  const aspectRatio = aspectRatioProp ?? (mode === 'cover' ? 16 / 9 : 1);
  const folder = folderProp ?? (mode === 'cover' ? 'covers' : 'avatars');
  const title = titleProp ?? (mode === 'cover' ? 'Update Cover Photo' : 'Update Profile Photo');
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number }>({ w: 800, h: 800 });
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setSourceUrl(null);
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setError('');
      setCameraError('');
      setUploadPct(0);
    }
  }, [open]);

  useEffect(() => {
    return () => stopCamera();
  }, []);

  if (!open) return null;

  const loadImageSrc = (url: string) => {
    setError('');
    setCameraError('');
    const img = new Image();
    img.onload = () => {
      setNaturalDims({ w: img.naturalWidth || 800, h: img.naturalHeight || 800 });
      setSourceUrl(url);
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
    };
    img.onerror = () => setError('Could not load selected image.');
    img.src = url;
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please choose a JPEG, PNG, or WebP photo.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') loadImageSrc(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const startCamera = async () => {
    setCameraError('');
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera capture is not supported in this browser. Choose a photo from your gallery.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: folder === 'avatars' ? 'user' : 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraError('Camera permission denied or no camera device detected.');
    }
  };

  const captureFromCamera = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const captured = canvas.toDataURL('image/jpeg', 0.9);
    stopCamera();
    loadImageSrc(captured);
  };

  const handleApplyAndUpload = async () => {
    if (!sourceUrl) return;
    setUploading(true);
    setError('');
    setUploadPct(10);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed processing crop image.'));
        el.src = sourceUrl;
      });
      const rect = computeCropRect({
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        aspectRatio,
        zoom,
        offsetX,
        offsetY,
      });
      const outW = aspectRatio === 1 ? 480 : 1280;
      const outH = Math.round(outW / aspectRatio);
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image cropping unavailable in this browser.');
      ctx.drawImage(img, rect.sx, rect.sy, rect.sWidth, rect.sHeight, 0, 0, outW, outH);

      const compactDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Could not encode cropped image.'))),
          'image/jpeg',
          0.88
        )
      );

      let uploadedUrl = compactDataUrl;
      try {
        const uploaded = await uploadMediaFile({
          file: blob,
          fileName: `${folder}_${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          folder,
          ownerId,
          onProgress: (p) => setUploadPct(p),
        });
        uploadedUrl = uploaded.url;
      } catch {
        // Fallback to compact JPEG data URL if server object storage fails temporarily
      }
      onComplete?.({ url: uploadedUrl, dataUrl: compactDataUrl });
      if (onUploaded) {
        await onUploaded(uploadedUrl, compactDataUrl);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to crop and upload photo.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo editor"
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {!sourceUrl && !cameraActive && (
            <div className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-4 bg-slate-50 dark:bg-slate-900/50">
              <ImageIcon className="w-10 h-10 text-[#1877F2] mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Choose a photo or take one with your camera
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Crop and position your photo before saving to your campus profile.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="h-9 px-4 rounded-xl bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload Photo
                </button>
                <button
                  type="button"
                  onClick={startCamera}
                  className="h-9 px-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Camera className="w-3.5 h-3.5 text-[#1877F2]" />
                  Use Camera
                </button>
              </div>
            </div>
          )}

          {cameraActive && (
            <div className="space-y-3">
              <div className="rounded-xl overflow-hidden bg-black aspect-video relative">
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={captureFromCamera}
                  className="h-9 px-4 rounded-xl bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Capture Photo
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="h-9 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Cancel Camera
                </button>
              </div>
            </div>
          )}

          {sourceUrl && (
            <div className="space-y-3">
              <div
                onPointerDown={(e) => {
                  dragStartRef.current = { x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY };
                }}
                onPointerMove={(e) => {
                  if (!dragStartRef.current) return;
                  const dx = (e.clientX - dragStartRef.current.x) / 140;
                  const dy = (e.clientY - dragStartRef.current.y) / 140;
                  setOffsetX(Math.max(-1, Math.min(1, dragStartRef.current.ox + dx)));
                  setOffsetY(Math.max(-1, Math.min(1, dragStartRef.current.oy + dy)));
                }}
                onPointerUp={() => {
                  dragStartRef.current = null;
                }}
                onPointerLeave={() => {
                  dragStartRef.current = null;
                }}
                style={{ aspectRatio: String(aspectRatio) }}
                className={`relative w-full max-h-[300px] mx-auto overflow-hidden bg-slate-900 select-none touch-none cursor-grab active:cursor-grabbing border-2 border-[#1877F2] ${
                  aspectRatio === 1 ? 'max-w-[280px] rounded-full' : 'rounded-xl'
                }`}
              >
                <img
                  src={sourceUrl}
                  alt="Crop preview"
                  draggable={false}
                  style={{
                    transform: `translate(${offsetX * 25}%, ${offsetY * 25}%) scale(${zoom})`,
                  }}
                  className="w-full h-full object-cover transition-transform duration-75"
                />
              </div>

              <p className="text-[11px] text-center text-slate-500">
                Drag photo to reposition ({naturalDims.w}×{naturalDims.h}px)
              </p>

              <div className="flex items-center gap-3 px-2">
                <ZoomOut className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  type="range"
                  aria-label="Zoom image"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="flex-1 accent-[#1877F2]"
                />
                <ZoomIn className="w-4 h-4 text-slate-400 shrink-0" />
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  title="Reset crop"
                  aria-label="Reset crop"
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="h-8 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Choose Another
                </button>
                <button
                  type="button"
                  onClick={startCamera}
                  className="h-8 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Retake Camera
                </button>
              </div>
            </div>
          )}

          {uploading && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <span>Uploading photo…</span>
                <span>{uploadPct}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-[#1877F2] transition-all duration-150"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            </div>
          )}

          {(error || cameraError) && (
            <p className="text-xs text-red-600 dark:text-red-400 font-medium">{error || cameraError}</p>
          )}

          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleFileChange}
          />
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!sourceUrl || uploading}
            onClick={handleApplyAndUpload}
            className="h-9 px-4 rounded-xl bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            {uploading ? 'Saving…' : 'Save Photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
