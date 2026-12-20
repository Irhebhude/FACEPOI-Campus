import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BadgeCheck,
  Flag,
  Image as ImageIcon,
  MapPin,
  MessageSquare,
  Plus,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import type { MarketplaceListing, UniversityRecord } from '../lib/types';
import { compressImageToDataUrl, formatRelativeTime } from '../lib/mediaUtils';
import { SafeImage } from './SafeImage';

interface MarketplaceViewProps {
  activeUniversity: UniversityRecord;
  listings: MarketplaceListing[];
  lowBandwidth: boolean;
  authUid: string | null;
  isAdmin: boolean;
  onOpenVerify: () => void;
  onCreateListing: (
    payload: Omit<MarketplaceListing, 'id' | 'sellerId' | 'sellerName' | 'sellerVerified' | 'status' | 'verifiedListing' | 'createdAt'>
  ) => Promise<void>;
  onUpdateStatus: (id: string, status: MarketplaceListing['status']) => Promise<void>;
  onDeleteListing: (id: string) => Promise<void>;
  onMessageSeller: (listing: MarketplaceListing) => Promise<void>;
  onReportListing: (listing: MarketplaceListing, reason: string) => Promise<void>;
}

export function MarketplaceView({
  activeUniversity,
  listings,
  lowBandwidth,
  authUid,
  isAdmin,
  onOpenVerify,
  onCreateListing,
  onUpdateStatus,
  onDeleteListing,
  onMessageSeller,
  onReportListing,
}: MarketplaceViewProps) {
  const [filterType, setFilterType] = useState<'all' | MarketplaceListing['listingType']>('all');
  const [showForm, setShowForm] = useState(false);

  const [listingType, setListingType] = useState<MarketplaceListing['listingType']>('product');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priceNgn, setPriceNgn] = useState('');
  const [priceUnit, setPriceUnit] = useState('');
  const [location, setLocation] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(
    () =>
      listings
        .filter((l) => l.universityId === activeUniversity.id)
        .filter((l) => (filterType === 'all' ? true : l.listingType === filterType)),
    [listings, activeUniversity.id, filterType]
  );

  const handlePhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const c = await compressImageToDataUrl(file, 880, 220_000);
      setImageDataUrl(c.dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!authUid) {
      onOpenVerify();
      return;
    }
    const price = Math.max(0, Math.round(Number(priceNgn || 0)));
    if (title.trim().length < 3 || description.trim().length < 3 || location.trim().length < 2) {
      setError('Fill in title, description, and campus location.');
      return;
    }
    setSaving(true);
    try {
      await onCreateListing({
        universityId: activeUniversity.id,
        listingType,
        title: title.trim(),
        description: description.trim(),
        priceNgn: price,
        priceUnit: priceUnit.trim() || undefined,
        location: location.trim(),
        imageDataUrl,
      });
      setTitle('');
      setDescription('');
      setPriceNgn('');
      setPriceUnit('');
      setLocation('');
      setImageDataUrl(undefined);
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create listing.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
            Marketplace &amp; Housing · {activeUniversity.shortName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Student goods, services, hostels &amp; roommates. Always inspect items in person in well-lit public areas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (authUid ? setShowForm((v) => !v) : onOpenVerify())}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" />
          Post Listing
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={listingType}
              onChange={(e) => setListingType(e.target.value as MarketplaceListing['listingType'])}
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            >
              <option value="product">Product</option>
              <option value="service">Student Service</option>
              <option value="accommodation">Accommodation / Hostel</option>
              <option value="roommate">Roommate Search</option>
            </select>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Listing title"
              className="sm:col-span-2 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <textarea
            required
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe condition, transparent rent breakdown, or service details…"
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="number"
              required
              min={0}
              value={priceNgn}
              onChange={(e) => setPriceNgn(e.target.value)}
              placeholder="Price in ₦"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={priceUnit}
              onChange={(e) => setPriceUnit(e.target.value)}
              placeholder="Unit (e.g. / year, starting)"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location (e.g. Ujemen, Ekpoma)"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="cursor-pointer inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB]">
              <ImageIcon className="w-4 h-4" />
              {imageDataUrl ? 'Photo attached' : 'Attach compressed photo'}
              <input type="file" accept="image/*" className="hidden" onChange={handlePhoto} />
            </label>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-3 py-2 text-xs text-slate-500">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">
                {saving ? 'Publishing…' : 'Publish Listing'}
              </button>
            </div>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </form>
      )}

      <div className="flex flex-wrap gap-2">
        {(['all', 'product', 'accommodation', 'roommate', 'service'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setFilterType(t)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold capitalize transition-colors ${
              filterType === t
                ? 'bg-[#07152E] dark:bg-[#2563EB] text-white'
                : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-2">
          <ShoppingBag className="w-7 h-7 text-[#2563EB] mx-auto" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            No live marketplace listings yet
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Post a verified textbook, laptop, hostel room, or student service for {activeUniversity.shortName}.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => {
            const isOwner = Boolean(authUid && item.sellerId === authUid);
            return (
              <article
                key={item.id}
                className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col"
              >
                {item.imageDataUrl && (
                  <SafeImage
                    src={item.imageDataUrl}
                    alt={item.title}
                    lowBandwidth={lowBandwidth}
                    className="w-full h-44 object-cover"
                  />
                )}
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] uppercase font-semibold tracking-wider text-[#2563EB]">
                        {item.listingType}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 capitalize">
                        {item.status}
                      </span>
                    </div>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">{item.title}</h3>
                    <p className="text-base font-extrabold text-[#07152E] dark:text-white">
                      ₦{item.priceNgn.toLocaleString('en-NG')}{' '}
                      {item.priceUnit && (
                        <span className="text-xs font-normal text-slate-500">{item.priceUnit}</span>
                      )}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{item.description}</p>
                    <p className="text-xs text-slate-500 flex items-center gap-1 pt-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {item.location} · {formatRelativeTime(item.createdAt)}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1 truncate">
                      {item.sellerName}
                      {item.sellerVerified && <BadgeCheck className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isOwner ? (
                        <select
                          value={item.status}
                          onChange={(e) => onUpdateStatus(item.id, e.target.value as MarketplaceListing['status'])}
                          className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          <option value="active">Active</option>
                          <option value="reserved">Reserved</option>
                          <option value="sold">Sold</option>
                        </select>
                      ) : (
                        <button
                          type="button"
                          onClick={() => (authUid ? onMessageSeller(item) : onOpenVerify())}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Message
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onReportListing(item, 'Suspected fraud or inaccurate listing')}
                        title="Report listing"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600"
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                      {(isOwner || isAdmin) && (
                        <button
                          type="button"
                          onClick={() => onDeleteListing(item.id)}
                          title="Delete listing"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
