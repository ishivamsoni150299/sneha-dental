import {
  Component, signal, computed, ChangeDetectionStrategy, inject, OnInit, OnDestroy,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ClinicApiService, ClinicRemovalError, StoredClinic } from '../../../core/services/clinic-api.service';
import { ModalDirective } from '../../../shared/directives/modal.directive';
import { BillingService, BillingPlan } from '../../../core/services/billing.service';
import { PLATFORM_PLANS } from '../../../core/config/clinic.config';

interface Toast { msg: string; type: 'success' | 'error'; clinicId?: string }
type ClinicStatusFilter = 'all' | 'live' | 'inactive' | 'attention';
type ClinicSort = 'attention' | 'name' | 'subscription';

@Component({
  selector: 'app-clinic-list',
  standalone: true,
  imports: [RouterLink, FormsModule, ModalDirective, NgTemplateOutlet],
  templateUrl: './clinic-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClinicListComponent implements OnInit, OnDestroy {
  private clinicStore = inject(ClinicApiService);
  private billing     = inject(BillingService);
  private router      = inject(Router);

  clinics          = signal<StoredClinic[]>([]);
  loading          = signal(true);
  error            = signal<string | null>(null);
  deleting         = signal<string | null>(null);
  toggling         = signal<string | null>(null);
  confirmDelete    = signal<StoredClinic | null>(null);
  deleteError      = signal<ClinicRemovalError | null>(null);
  search           = signal('');
  statusFilter     = signal<ClinicStatusFilter>('all');
  sortBy           = signal<ClinicSort>('attention');
  expandedClinicId = signal<string | null>(null);
  toast            = signal<Toast | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // ── Billing ───────────────────────────────────────────────────────────────
  billingClinicId  = signal<string | null>(null);   // which card is showing plan picker
  billingPlan      = signal<BillingPlan>('starter'); // selected plan in picker
  sendingPayment   = signal<string | null>(null);    // id being processed

  // ── Coming Soon ───────────────────────────────────────────────────────────
  togglingComingSoon = signal<string | null>(null);
  readonly updating = computed(() => Boolean(this.deleting() || this.toggling() || this.togglingComingSoon()
    || this.sendingPayment() || this.reconcilingPayment()));

  // ── Derived ───────────────────────────────────────────────────────────────
  filteredClinics = computed(() => {
    const q = this.search().toLowerCase().trim();
    const status = this.statusFilter();
    const sort = this.sortBy();

    return this.clinics()
      .filter(clinic => {
        const matchesQuery = !q || [
          clinic.name,
          clinic.doctorName,
          clinic.city,
          clinic.domain,
          clinic.hostedDomain,
          clinic.marketplaceSlug,
          clinic.marketplaceProfile?.locality,
        ].some(value => value?.toLowerCase().includes(q));

        if (!matchesQuery) return false;
        if (status === 'live') return clinic.active && !clinic.comingSoon;
        if (status === 'inactive') return !clinic.active || clinic.comingSoon;
        if (status === 'attention') return this.clinicNeedsAttention(clinic);
        return true;
      })
      .sort((first, second) => {
        if (sort === 'name') return first.name.localeCompare(second.name);
        if (sort === 'subscription') {
          return this.subscriptionPriority(first) - this.subscriptionPriority(second)
            || first.name.localeCompare(second.name);
        }
        return this.clinicReadiness(first).percentage - this.clinicReadiness(second).percentage
          || first.name.localeCompare(second.name);
      });
  });

  totalCount    = computed(() => this.clinics().length);
  activeCount   = computed(() => this.clinics().filter(c => c.active && !c.comingSoon).length);
  inactiveCount = computed(() => this.clinics().filter(c => !c.active || c.comingSoon).length);
  attentionCount = computed(() => this.clinics().filter(clinic => this.clinicNeedsAttention(clinic)).length);

  clinicReadiness(clinic: StoredClinic): { percentage: number; missing: string[] } {
    const checks = [
      { label: 'doctor profile', complete: Boolean(clinic.doctorName?.trim()) },
      { label: 'phone number', complete: Boolean(clinic.phone?.trim()) },
      { label: 'clinic address', complete: Boolean(clinic.addressLine1?.trim() && clinic.city?.trim()) },
      { label: 'website domain', complete: Boolean(clinic.domain?.trim() || clinic.hostedDomain?.trim()) },
      { label: 'services', complete: Boolean(clinic.services?.length) },
      { label: 'business hours', complete: Boolean(clinic.hours?.length) },
      { label: 'booking reference', complete: Boolean(clinic.bookingRefPrefix?.trim()) },
    ];
    const complete = checks.filter(check => check.complete).length;
    return {
      percentage: Math.round((complete / checks.length) * 100),
      missing: checks.filter(check => !check.complete).map(check => check.label),
    };
  }

  clinicNeedsAttention(clinic: StoredClinic): boolean {
    const subscriptionStatus = clinic.subscriptionStatus ?? 'trial';
    const isPaid = (clinic.subscriptionPlan ?? 'trial') !== 'trial';
    return this.clinicReadiness(clinic).percentage < 100
      || (isPaid && (
        subscriptionStatus === 'expired'
        || subscriptionStatus === 'cancelled'
        || subscriptionStatus === 'pending'
      ));
  }

  clearFilters(): void {
    this.closeOperations();
    this.search.set('');
    this.statusFilter.set('all');
    this.sortBy.set('attention');
  }

  toggleOperations(clinicId: string): void {
    const nextClinicId = this.expandedClinicId() === clinicId ? null : clinicId;
    this.closeOperations();
    this.expandedClinicId.set(nextClinicId);
  }

  closeOperations(): void {
    this.expandedClinicId.set(null);
    this.closeBilling();
    this.cancelDelete();
  }

  private subscriptionPriority(clinic: StoredClinic): number {
    if ((clinic.subscriptionPlan ?? 'trial') === 'trial') return 3;
    const priorities: Record<string, number> = {
      expired: 0,
      cancelled: 1,
      pending: 2,
      trial: 3,
      active: 4,
    };
    return priorities[clinic.subscriptionStatus ?? 'trial'] ?? 5;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────
  async ngOnInit() {
    await this.load();
  }

  ngOnDestroy(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  async load() {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.clinics.set(await this.clinicStore.getAll());
    } catch {
      this.error.set('Failed to load clinics. Please refresh.');
    } finally {
      this.loading.set(false);
    }
  }

  requestDelete(clinic: StoredClinic) {
    if (this.updating()) return;
    this.closeBilling();
    this.toast.set(null);
    this.deleteError.set(null);
    this.confirmDelete.set(clinic);
  }

  cancelDelete() {
    if (this.deleting()) return;
    this.confirmDelete.set(null);
    this.deleteError.set(null);
  }

  async confirmRemove() {
    const clinic = this.confirmDelete();
    if (!clinic || this.updating() || this.deleteError()) return;
    this.deleting.set(clinic.id);
    try {
      await this.clinicStore.remove(clinic.id);
      this.clinics.update(list => list.filter(c => c.id !== clinic.id));
      this.confirmDelete.set(null);
      this.expandedClinicId.set(null);
      if (this.preparedPayment()?.clinicId === clinic.id) this.preparedPayment.set(null);
      if (!this.totalCount()) this.clearFilters();
      this.showToast(`"${clinic.name}" deleted.`, 'success');
    } catch (error) {
      this.deleteError.set(error instanceof ClinicRemovalError ? error : new ClinicRemovalError(0));
    } finally {
      this.deleting.set(null);
    }
  }

  // ── Quick active toggle ───────────────────────────────────────────────────
  async toggleActive(clinic: StoredClinic) {
    if (this.updating()) return;
    this.toggling.set(clinic.id);
    try {
      const newActive = !clinic.active;
      await this.clinicStore.update(clinic.id, { active: newActive });
      this.clinics.update(list =>
        list.map(c => c.id === clinic.id ? { ...c, active: newActive } : c)
      );
      this.showToast(`Website ${newActive ? 'enabled' : 'disabled'} for ${clinic.name}.`, 'success', clinic.id);
    } catch {
      this.showToast(`Could not update website access for ${clinic.name}.`, 'error', clinic.id);
    } finally {
      this.toggling.set(null);
    }
  }

  // ── Subscription badge ────────────────────────────────────────────────────
  subscriptionBadge(clinic: StoredClinic): { label: string; classes: string } {
    const status = clinic.subscriptionStatus ?? 'trial';
    const plan   = clinic.subscriptionPlan   ?? 'trial';
    const planLabel = PLATFORM_PLANS[plan]?.label ?? 'Free';

    if (plan === 'trial') {
      return { label: 'Free · No expiry', classes: 'ui-badge ui-badge-info' };
    }

    if (status === 'active') {
      return { label: `${planLabel} · Active`, classes: 'ui-badge ui-badge-success' };
    }
    if (status === 'pending') {
      return { label: `${planLabel} · Pending`, classes: 'ui-badge ui-badge-warning' };
    }
    if (status === 'expired') {
      return { label: `${planLabel} · Expired`, classes: 'ui-badge ui-badge-danger' };
    }
    if (status === 'cancelled') {
      return { label: `${planLabel} · Cancelled`, classes: 'ui-badge' };
    }
    return { label: 'Plan not set', classes: 'ui-badge ui-badge-warning' };
  }

  marketplaceLabel(clinic: StoredClinic): string {
    switch (clinic.marketplaceStatus) {
      case 'verified': return 'Marketplace verified';
      case 'pending': return 'Marketplace pending';
      case 'suspended': return 'Marketplace suspended';
      default: return 'Not on marketplace';
    }
  }

  // ── Billing ───────────────────────────────────────────────────────────────
  openBilling(clinicId: string) {
    if (this.updating()) return;
    this.recoverySubscriptionId = '';
    this.expandedClinicId.set(clinicId);
    this.billingClinicId.set(clinicId);
    this.confirmDelete.set(null);
    this.billingPlan.set('starter');
  }

  closeBilling() {
    this.billingClinicId.set(null);
    this.recoverySubscriptionId = '';
  }

  billingPlanPrice(plan: BillingPlan): string {
    const amount = this.billing.planAmount(plan, 'monthly');
    return `₹${amount.toLocaleString('en-IN')}/month`;
  }

  readonly preparedPayment = signal<{ clinicId: string; url: string; whatsappUrl: string } | null>(null);
  recoverySubscriptionId = '';
  readonly reconcilingPayment = signal(false);

  async reconcilePayment(clinic: StoredClinic): Promise<void> {
    if (this.updating() || !this.recoverySubscriptionId.trim()) return;
    this.reconcilingPayment.set(true);
    try {
      const status = await this.billing.reconcileClinic(clinic.id, this.recoverySubscriptionId.trim());
      if (status.plan && status.status) this.clinics.update(list => list.map(c => c.id === clinic.id
        ? { ...c, subscriptionPlan: status.plan!, subscriptionStatus: status.status as StoredClinic['subscriptionStatus'] } : c));
      if (status.status === 'active') {
        this.closeBilling();
        if (this.preparedPayment()?.clinicId === clinic.id) this.preparedPayment.set(null);
      }
      this.showToast(`Payment status for ${clinic.name}: ${status.status ?? 'pending'}.`, 'success', clinic.id);
    } catch (error) {
      this.showToast(error instanceof Error ? error.message : 'Could not reconcile payment.', 'error', clinic.id);
    } finally { this.reconcilingPayment.set(false); }
  }

  async sendPaymentLink(clinic: StoredClinic) {
    if (this.updating()) return;
    const plan = this.billingPlan();
    const cycle = 'monthly';
    this.sendingPayment.set(clinic.id);
    try {
      const phone = clinic.whatsappNumber || clinic.phone?.replace(/\D/g, '');
      const result = await this.billing.createSubscription(
        clinic.id,
        plan,
        cycle,
        clinic.name,
        phone,
      );

      const waUrl = this.billing.whatsappPaymentMessage(
        clinic.name,
        plan,
        cycle,
        result.paymentUrl,
        result.paymentMode,
      );
      this.preparedPayment.set({ clinicId: clinic.id, url: result.paymentUrl, whatsappUrl: waUrl });
      this.closeBilling();
      this.showToast(`Payment link ready for ${clinic.name}.`, 'success', clinic.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create payment link.';
      this.showToast(msg, 'error', clinic.id);
    } finally {
      this.sendingPayment.set(null);
    }
  }

  // ── Coming Soon toggle ────────────────────────────────────────────────────
  async toggleComingSoon(clinic: StoredClinic) {
    if (this.updating()) return;
    this.togglingComingSoon.set(clinic.id);
    try {
      const next = !clinic.comingSoon;
      await this.clinicStore.update(clinic.id, { comingSoon: next });
      this.clinics.update(list =>
        list.map(c => c.id === clinic.id ? { ...c, comingSoon: next } : c)
      );
      this.showToast(`Coming soon page ${next ? 'enabled' : 'disabled'} for ${clinic.name}.`, 'success', clinic.id);
    } catch {
      this.showToast(`Could not update the coming soon page for ${clinic.name}.`, 'error', clinic.id);
    } finally {
      this.togglingComingSoon.set(null);
    }
  }

  // ── Navigate ──────────────────────────────────────────────────────────────
  edit(id: string) {
    void this.router.navigate(['/business/clinics', id, 'edit']);
  }

  // ── Toast ─────────────────────────────────────────────────────────────────
  private showToast(msg: string, type: Toast['type'], clinicId?: string) {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (clinicId && this.expandedClinicId() === clinicId && !this.filteredClinics().some(c => c.id === clinicId)) {
      this.closeOperations();
    }
    this.toast.set({ msg, type, clinicId });
    if (type === 'success') this.toastTimer = setTimeout(() => this.toast.set(null), 6000);
  }
}
