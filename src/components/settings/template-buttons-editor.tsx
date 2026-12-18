'use client';

import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface TemplateButtonsEditorProps {
  buttons: string[];
  onChange: (buttons: string[]) => void;
  maxButtons: number;
  error?: string;
}

/**
 * Up-to-N quick-reply button list editor for the New Template dialog
 * — pulled out of template-create-dialog.tsx to keep that file under
 * the project's ~400-line guideline.
 */
export function TemplateButtonsEditor({ buttons, onChange, maxButtons, error }: TemplateButtonsEditorProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="text-slate-300">Quick-reply buttons (up to {maxButtons})</Label>
        {buttons.length < maxButtons && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange([...buttons, ''])}
            className="h-7 text-slate-400 hover:text-white"
          >
            <Plus className="size-3" /> Add
          </Button>
        )}
      </div>
      {buttons.map((label, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            placeholder="e.g. Track order"
            value={label}
            onChange={(e) => {
              const next = [...buttons];
              next[i] = e.target.value;
              onChange(next);
            }}
            className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onChange(buttons.filter((_, j) => j !== i))}
            className="text-slate-400 hover:text-red-400 shrink-0"
          >
            <X className="size-4" />
          </Button>
        </div>
      ))}
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
