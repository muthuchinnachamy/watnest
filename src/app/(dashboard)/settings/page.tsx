'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Settings, MessageSquare, Tag, User, Palette, ShieldCheck, QrCode, Users, Loader2, Plug, Gift, CreditCard, History, Store } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { WhatsAppConfig } from '@/components/settings/whatsapp-config';
import { TemplateManager } from '@/components/settings/template-manager';
import { TagManager } from '@/components/settings/tag-manager';
import { ProfileForm } from '@/components/settings/profile-form';
import { PasswordForm } from '@/components/settings/password-form';
import { SessionsCard } from '@/components/settings/sessions-card';
import { AppearancePanel } from '@/components/settings/appearance-panel';
import { ConsentSettingsPanel } from '@/components/settings/consent-settings-panel';
import { QrOptInPanel } from '@/components/settings/qr-optin-panel';
import { TeamPanel } from '@/components/settings/team-panel';
import { PlanPanel } from '@/components/settings/plan-panel';
import { ConnectNumberPanel } from '@/components/settings/connect-number-panel';
import { EmbeddedSignupPanel } from '@/components/settings/embedded-signup-panel';
import { OffersPanel } from '@/components/settings/offers-panel';
import { BusinessPackSettingsPanel } from '@/components/settings/business-pack-settings-panel';
import { ActivityPanel } from '@/components/settings/activity-panel';
import { useBusinessRole } from '@/hooks/use-business-role';
import { useAuth } from '@/hooks/use-auth';
import { canAccessSettings } from '@/lib/business/roles';
import { can } from '@/lib/auth/permissions';

const TAB_VALUES = [
  'profile',
  'whatsapp',
  'connect-number',
  'templates',
  'tags',
  'consent',
  'qr-optin',
  'offers',
  'business',
  'appearance',
  'team',
  'plan',
  'activity',
] as const;
type TabValue = (typeof TAB_VALUES)[number];

function isTabValue(v: string | null): v is TabValue {
  return !!v && (TAB_VALUES as readonly string[]).includes(v);
}

export default function SettingsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { role, businessId, loading: roleLoading } = useBusinessRole();
  const { showLegacyWhatsappConfig } = useAuth();

  // The URL is the single source of truth for the active tab — no
  // local state, no sync effect. A previous revision duplicated this
  // into `useState` + a sync effect, which tripped React 19's
  // set-state-in-effect rule and was also redundant. The legacy
  // "whatsapp" tab is excluded from valid values while hidden, so a
  // stale/typed-in ?tab=whatsapp falls back to profile instead of
  // rendering a tab with no trigger to click back from.
  const queryTab = searchParams.get('tab');
  const tab: TabValue =
    isTabValue(queryTab) && (queryTab !== 'whatsapp' || showLegacyWhatsappConfig) ? queryTab : 'profile';

  const onChange = (next: TabValue) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    router.replace(`/settings?${params.toString()}`, { scroll: false });
  };

  if (roleLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="size-6 animate-spin text-slate-400" />
      </div>
    );
  }

  // Staff get inbox/contacts/redeem only — no settings, no billing
  // (M1-2). A platform admin with no business of their own (role is
  // null, not 'staff') still gets the page, same as today.
  if (role !== null && !canAccessSettings(role)) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <ShieldCheck className="size-8 text-slate-500" />
        <p className="text-sm text-slate-400">
          Settings are managed by the business owner. Contact your owner for changes.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        <p className="text-sm text-slate-400 mt-1">
          Manage your profile, WhatsApp® integration, message templates, and
          tags.
        </p>
      </div>

      <Tabs value={tab} onValueChange={(v) => onChange(v as TabValue)}>
        <TabsList className="bg-slate-900 border border-slate-700">
          <TabsTrigger
            value="profile"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <User className="size-4" />
            Profile
          </TabsTrigger>
          {showLegacyWhatsappConfig && (
            <TabsTrigger
              value="whatsapp"
              className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
            >
              <Settings className="size-4" />
              WhatsApp Config
            </TabsTrigger>
          )}
          <TabsTrigger
            value="connect-number"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <Plug className="size-4" />
            Connect Number
          </TabsTrigger>
          <TabsTrigger
            value="templates"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <MessageSquare className="size-4" />
            Templates
          </TabsTrigger>
          <TabsTrigger
            value="tags"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <Tag className="size-4" />
            Tags
          </TabsTrigger>
          <TabsTrigger
            value="consent"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <ShieldCheck className="size-4" />
            Consent
          </TabsTrigger>
          <TabsTrigger
            value="qr-optin"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <QrCode className="size-4" />
            Opt-in QR
          </TabsTrigger>
          <TabsTrigger
            value="offers"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <Gift className="size-4" />
            Offers
          </TabsTrigger>
          <TabsTrigger
            value="business"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <Store className="size-4" />
            Business
          </TabsTrigger>
          <TabsTrigger
            value="appearance"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <Palette className="size-4" />
            Appearance
          </TabsTrigger>
          <TabsTrigger
            value="team"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <Users className="size-4" />
            Team
          </TabsTrigger>
          <TabsTrigger
            value="plan"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <CreditCard className="size-4" />
            Plan
          </TabsTrigger>
          <TabsTrigger
            value="activity"
            className="data-active:bg-slate-800 data-active:text-primary text-slate-400"
          >
            <History className="size-4" />
            Activity
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="space-y-6">
          <ProfileForm />
          <PasswordForm />
          <SessionsCard />
        </TabsContent>

        {showLegacyWhatsappConfig && (
          <TabsContent value="whatsapp">
            <WhatsAppConfig />
          </TabsContent>
        )}

        <TabsContent value="connect-number" className="space-y-6">
          {role !== null && !can(role, 'whatsapp.connect') ? (
            <p className="text-sm text-slate-400 py-8 text-center">
              Connecting WhatsApp is managed by the business owner.
            </p>
          ) : businessId ? (
            <>
              {process.env.NEXT_PUBLIC_ES_ENABLED === 'true' && <EmbeddedSignupPanel businessId={businessId} />}
              <ConnectNumberPanel businessId={businessId} />
            </>
          ) : (
            <p className="text-sm text-slate-400 py-8 text-center">
              No business found for your account yet. Platform admins: open this
              from Admin → Businesses → a business to manage its WhatsApp connection.
            </p>
          )}
        </TabsContent>

        <TabsContent value="templates">
          <TemplateManager />
        </TabsContent>

        <TabsContent value="tags">
          <TagManager />
        </TabsContent>

        <TabsContent value="consent">
          <ConsentSettingsPanel />
        </TabsContent>

        <TabsContent value="qr-optin">
          {businessId ? (
            <QrOptInPanel businessId={businessId} />
          ) : (
            <p className="text-sm text-slate-400 py-8 text-center">
              No business found for your account yet. Platform admins: open this
              from Admin → Businesses → a business to manage its opt-in QR.
            </p>
          )}
        </TabsContent>

        <TabsContent value="offers">
          {businessId ? (
            <OffersPanel businessId={businessId} />
          ) : (
            <p className="text-sm text-slate-400 py-8 text-center">
              No business found for your account yet. Platform admins: open this
              from Admin → Businesses → a business to manage its offers.
            </p>
          )}
        </TabsContent>

        <TabsContent value="business">
          {businessId ? (
            <BusinessPackSettingsPanel businessId={businessId} />
          ) : (
            <p className="text-sm text-slate-400 py-8 text-center">
              No business found for your account yet. Platform admins: open this
              from Admin → Businesses → a business to manage its details.
            </p>
          )}
        </TabsContent>

        <TabsContent value="appearance">
          <AppearancePanel />
        </TabsContent>

        <TabsContent value="team">
          <TeamPanel />
        </TabsContent>

        <TabsContent value="plan">
          <PlanPanel />
        </TabsContent>

        <TabsContent value="activity">
          <ActivityPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
