'use client';

import { ImageUp, Paperclip } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type HeaderType = 'none' | 'text' | 'image' | 'video' | 'document';

const MEDIA_ACCEPT: Record<'image' | 'video' | 'document', string> = {
  image: 'image/jpeg,image/png',
  video: 'video/mp4,video/3gpp',
  document: 'application/pdf',
};

const MEDIA_PICKER_LABEL: Record<'image' | 'video' | 'document', string> = {
  image: 'Choose a JPEG or PNG',
  video: 'Choose an MP4 video',
  document: 'Choose a PDF',
};

interface TemplateHeaderFieldsProps {
  name: string;
  onNameChange: (name: string) => void;
  normalizedName: string;
  category: 'Marketing' | 'Utility';
  onCategoryChange: (category: 'Marketing' | 'Utility') => void;
  language: 'en' | 'ta';
  onLanguageChange: (language: 'en' | 'ta') => void;
  headerType: HeaderType;
  onHeaderTypeChange: (type: HeaderType) => void;
  headerText: string;
  onHeaderTextChange: (text: string) => void;
  headerExample: string;
  onHeaderExampleChange: (example: string) => void;
  headerHasVariable: boolean;
  headerMediaFileName: string | null;
  onHeaderMediaPick: (file: File | null) => void;
  fieldErrors: Record<string, string>;
}

/**
 * Name/category/language + header-type fields for the New Template
 * dialog — pulled out of template-create-dialog.tsx to keep that
 * file under the project's ~400-line guideline. Body/footer/buttons
 * stay in the parent since they drive the live preview directly.
 */
export function TemplateHeaderFields({
  name,
  onNameChange,
  normalizedName,
  category,
  onCategoryChange,
  language,
  onLanguageChange,
  headerType,
  onHeaderTypeChange,
  headerText,
  onHeaderTextChange,
  headerExample,
  onHeaderExampleChange,
  headerHasVariable,
  headerMediaFileName,
  onHeaderMediaPick,
  fieldErrors,
}: TemplateHeaderFieldsProps) {
  return (
    <>
      <div className="space-y-2">
        <Label className="text-slate-300">Template Name</Label>
        <Input
          placeholder="e.g. order_confirmation"
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
        />
        {name.trim() && (
          <p className="text-[11px] text-slate-500">
            Will be submitted as <code>{normalizedName || '(empty)'}</code>
          </p>
        )}
        {fieldErrors.name && <p className="text-xs text-red-400">{fieldErrors.name}</p>}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label className="text-slate-300">Category</Label>
          <Select value={category} onValueChange={(val) => onCategoryChange(val as 'Marketing' | 'Utility')}>
            <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-slate-800 border-slate-700">
              <SelectItem value="Marketing" className="text-white focus:bg-slate-700 focus:text-white">Marketing</SelectItem>
              <SelectItem value="Utility" className="text-white focus:bg-slate-700 focus:text-white">Utility</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label className="text-slate-300">Language</Label>
          <Select value={language} onValueChange={(val) => onLanguageChange(val as 'en' | 'ta')}>
            <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-slate-800 border-slate-700">
              <SelectItem value="en" className="text-white focus:bg-slate-700 focus:text-white">English</SelectItem>
              <SelectItem value="ta" className="text-white focus:bg-slate-700 focus:text-white">Tamil</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label className="text-slate-300">Header</Label>
        <Select value={headerType} onValueChange={(val) => onHeaderTypeChange(val as HeaderType)}>
          <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-slate-800 border-slate-700">
            <SelectItem value="none" className="text-white focus:bg-slate-700 focus:text-white">None</SelectItem>
            <SelectItem value="text" className="text-white focus:bg-slate-700 focus:text-white">Text</SelectItem>
            <SelectItem value="image" className="text-white focus:bg-slate-700 focus:text-white">Image</SelectItem>
            <SelectItem value="video" className="text-white focus:bg-slate-700 focus:text-white">Video</SelectItem>
            <SelectItem value="document" className="text-white focus:bg-slate-700 focus:text-white">Document</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {headerType === 'text' && (
        <div className="space-y-2">
          <Input
            placeholder="Header text — e.g. Hi {{1}}!"
            value={headerText}
            onChange={(e) => onHeaderTextChange(e.target.value)}
            className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
          />
          {fieldErrors.headerText && <p className="text-xs text-red-400">{fieldErrors.headerText}</p>}
          {headerHasVariable && (
            <>
              <Input
                placeholder="Sample value for {{1}} in the header"
                value={headerExample}
                onChange={(e) => onHeaderExampleChange(e.target.value)}
                className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
              />
              {fieldErrors.headerExample && <p className="text-xs text-red-400">{fieldErrors.headerExample}</p>}
            </>
          )}
        </div>
      )}

      {(headerType === 'image' || headerType === 'video' || headerType === 'document') && (
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-slate-700 px-3 py-2 text-sm text-slate-400 hover:bg-slate-800">
            {headerType === 'image' ? <ImageUp className="size-4" /> : <Paperclip className="size-4" />}
            {headerMediaFileName ?? MEDIA_PICKER_LABEL[headerType]}
            <input
              type="file"
              accept={MEDIA_ACCEPT[headerType]}
              className="hidden"
              onChange={(e) => onHeaderMediaPick(e.target.files?.[0] ?? null)}
            />
          </label>
          {fieldErrors.headerMedia && <p className="text-xs text-red-400">{fieldErrors.headerMedia}</p>}
        </div>
      )}
    </>
  );
}
