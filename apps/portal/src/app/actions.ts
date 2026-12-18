'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { ApiError, apiSend } from '@/lib/api';
import { formString } from '@/lib/format';
import { FormInputError } from '@/lib/forms';
import { readApps } from '@/lib/customer-setup';
import { readTerms } from '@/lib/plan-catalogue';

/**
 * Every mutation the portal can make. Each is a thin, typed call to the control API with the
 * operator's own token; the API decides, authorises and audits. Nothing here holds state.
 *
 * Every form carries an `idempotencyKey` minted once when it is drawn, sent as `Idempotency-Key`:
 * a double click, a retried submission or a flaky connection performs the action once.
 */
export interface FormState {
  readonly error?: string;
  readonly message?: string;
  /** A value shown once and never again — a newly issued service credential. */
  readonly secret?: string;
}

type Action = (state: FormState, data: FormData) => Promise<FormState>;

const required = (data: FormData, name: string): string => {
  const value = formString(data, name);
  if (value === undefined) throw new FormInputError(`${name} is required.`);
  return value;
};

const optionalNumber = (data: FormData, name: string): number | undefined => {
  const value = formString(data, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new FormInputError(`${name} must be a whole number.`);
  return parsed;
};

const isoOrUndefined = (data: FormData, name: string): string | undefined => {
  const value = formString(data, name);
  if (value === undefined) return undefined;
  // A date input gives YYYY-MM-DD; a term ends at the end of that day, UTC.
  const date = new Date(`${value}T23:59:59.000Z`);
  if (Number.isNaN(date.getTime())) throw new FormInputError(`${name} is not a date.`);
  return date.toISOString();
};

/** Runs the call, turning an API refusal into a message the form shows. Redirects pass through. */
function action(
  run: (data: FormData, key: string | undefined) => Promise<FormState | undefined>,
): Action {
  return async (_state, data) => {
    try {
      return (await run(data, formString(data, 'idempotencyKey'))) ?? {};
    } catch (error) {
      if (error instanceof FormInputError) return { error: error.message };
      if (error instanceof ApiError) {
        const issues = Array.isArray(error.details?.['issues'])
          ? ` ${(error.details['issues'] as string[]).join('; ')}`
          : '';
        return { error: `${error.message}${issues}` };
      }
      throw error;
    }
  };
}

// --- Customers ---------------------------------------------------------------------------------

// --- The guided flow: a customer and its apps in one step -----------------------------------------

/** What the customer page says after a guided step, so the operator sees what happened. */
const setupNotice = (result: { tenants: unknown[]; onboardings: unknown[] }): string =>
  result.onboardings.length > 0
    ? 'school-requested'
    : result.tenants.length > 0
      ? 'apps-added'
      : 'created';

export const setUpCustomer = action(async (data, key) => {
  const country = formString(data, 'country');
  const customer = {
    name: required(data, 'name'),
    ...(formString(data, 'legalName') !== undefined && {
      legalName: formString(data, 'legalName'),
    }),
    ...(country !== undefined && { country: country.toUpperCase() }),
    ...(formString(data, 'contactEmail') !== undefined && {
      contactEmail: formString(data, 'contactEmail'),
    }),
  };
  const apps = readApps(data);
  if (apps.length === 0) {
    // No app ticked: the plain create, which needs only customers:write.
    const created = await apiSend<{ id: string }>('POST', '/admin/customers', customer, key);
    redirect(`/customers/${created.id}?done=created`);
  }
  const result = await apiSend<{ customerId: string; tenants: unknown[]; onboardings: unknown[] }>(
    'POST',
    '/admin/customers/setup',
    { customer, apps },
    key,
  );
  redirect(`/customers/${result.customerId}?done=${setupNotice(result)}`);
});

export const addApps = action(async (data, key) => {
  const customerId = required(data, 'customerId');
  const apps = readApps(data);
  if (apps.length === 0) throw new FormInputError('Tick at least one app to add.');
  const result = await apiSend<{ tenants: unknown[]; onboardings: unknown[] }>(
    'POST',
    `/admin/customers/${customerId}/apps`,
    { apps },
    key,
  );
  redirect(`/customers/${customerId}?done=${setupNotice(result)}`);
});

// --- A School tenant for a customer (School walkthrough H-1), on the customer's page like Docs and Work

export const retryNewSchool = action(async (data, key) => {
  await apiSend('POST', `/admin/onboardings/${required(data, 'onboardingId')}/retry`, {}, key);
  revalidatePath(`/customers/${required(data, 'customerId')}`);
  return { message: 'Asked for again.' };
});

export const setCustomerStatus = action(async (data, key) => {
  const id = required(data, 'customerId');
  await apiSend(
    'PATCH',
    `/admin/customers/${id}`,
    { expectedVersion: Number(required(data, 'version')), status: required(data, 'status') },
    key,
  );
  revalidatePath(`/customers/${id}`);
  return { message: 'Customer updated.' };
});

export const linkTenant = action(async (data, key) => {
  const customerId = required(data, 'customerId');
  const sightingId = formString(data, 'sightingId');
  // A tenant the product reported: the API takes its product, identifier and deployment from what
  // the product sent, so the form sends only which one and, optionally, a display name.
  if (sightingId !== undefined) {
    const displayName = formString(data, 'displayName');
    await apiSend(
      'POST',
      `/admin/customers/${customerId}/tenants`,
      { sightingId, ...(displayName !== undefined && { displayName }) },
      key,
    );
    revalidatePath(`/customers/${customerId}`);
    return { message: 'Tenant linked.' };
  }
  const deploymentType = required(data, 'deploymentType');
  await apiSend(
    'POST',
    `/admin/customers/${customerId}/tenants`,
    {
      product: required(data, 'product'),
      tenantRef: required(data, 'tenantRef'),
      deploymentType,
      ...(deploymentType === 'SAAS' && { deploymentId: required(data, 'deploymentId') }),
      displayName: required(data, 'displayName'),
    },
    key,
  );
  revalidatePath(`/customers/${customerId}`);
  return { message: 'Tenant linked.' };
});

// --- Deployments and credentials ----------------------------------------------------------------

export const createDeployment = action(async (data, key) => {
  await apiSend(
    'POST',
    '/admin/deployments',
    { product: required(data, 'product'), name: required(data, 'name') },
    key,
  );
  revalidatePath('/deployments');
  return { message: 'Deployment created.' };
});

export const issueCredential = action(async (data, key) => {
  const deploymentId = required(data, 'deploymentId');
  const issued = await apiSend<
    | { token: string; delivered?: undefined }
    | { delivered: { secretName: string; versionId: string } }
  >(
    'POST',
    `/admin/deployments/${deploymentId}/credentials`,
    { label: required(data, 'label') },
    key,
  );
  revalidatePath('/deployments');
  if (issued.delivered !== undefined) {
    // Written straight to the deployment's AWS secret; nobody sees or copies it.
    return {
      message: `Credential stored in AWS secret ${issued.delivered.secretName} (version ${issued.delivered.versionId.slice(0, 8)}). The product uses it from its next start. Revoke the old credential once it does.`,
    };
  }
  return {
    message: 'Copy this credential now. It is not stored and cannot be shown again.',
    secret: issued.token,
  };
});

export const revokeCredential = action(async (data, key) => {
  await apiSend('POST', `/admin/credentials/${required(data, 'credentialId')}/revoke`, {}, key);
  revalidatePath('/deployments');
  return { message: 'Credential revoked. The deployment is refused from its next request.' };
});

// --- Plans --------------------------------------------------------------------------------------

/** Price, billing period, trial and grace, as the API takes them. */
const commercialTerms = (data: FormData) => ({
  priceMinor: optionalNumber(data, 'priceMinor') ?? null,
  currency: formString(data, 'currency')?.toUpperCase() ?? null,
  billingPeriod: formString(data, 'billingPeriod') ?? null,
  trialDays: optionalNumber(data, 'trialDays') ?? 0,
  graceDays: optionalNumber(data, 'graceDays') ?? 14,
});

/**
 * A plan and its first draft version, in one form. The terms are read before anything is sent, so
 * a mistake in them creates nothing. The version's call carries its own key derived from the form's,
 * so a retry after a failed version replays the plan and tries the version again.
 */
export const createPlan = action(async (data, key) => {
  const product = required(data, 'product');
  const terms = { ...readTerms(product, data), ...commercialTerms(data) };
  const plan = await apiSend<{ id: string }>(
    'POST',
    '/admin/plans',
    {
      product,
      code: required(data, 'code'),
      name: required(data, 'name'),
      ...(formString(data, 'description') !== undefined && {
        description: formString(data, 'description'),
      }),
    },
    key,
  );
  try {
    await apiSend(
      'POST',
      `/admin/plans/${plan.id}/versions`,
      terms,
      key === undefined ? undefined : `${key}-v1`,
    );
  } catch (error) {
    // The plan exists now: say so, so the operator finishes it on its page instead of making it twice.
    if (!(error instanceof ApiError)) throw error;
    revalidatePath('/plans');
    return {
      error: `The plan was created, but its first version was not: ${error.message} Open the plan in the list above and draft its version there.`,
    };
  }
  redirect(`/plans/${plan.id}`);
});

export const draftVersion = action(async (data, key) => {
  const planId = required(data, 'planId');
  await apiSend(
    'POST',
    `/admin/plans/${planId}/versions`,
    { ...readTerms(required(data, 'product'), data), ...commercialTerms(data) },
    key,
  );
  revalidatePath(`/plans/${planId}`);
  return { message: 'Draft version created. Publish it to sell it.' };
});

export const publishVersion = action(async (data, key) => {
  await apiSend('POST', `/admin/plan-versions/${required(data, 'versionId')}/publish`, {}, key);
  revalidatePath(`/plans/${required(data, 'planId')}`);
  return { message: 'Published. Its terms are now frozen.' };
});

export const retireVersion = action(async (data, key) => {
  await apiSend('POST', `/admin/plan-versions/${required(data, 'versionId')}/retire`, {}, key);
  revalidatePath(`/plans/${required(data, 'planId')}`);
  return { message: 'Retired. Existing subscribers keep it; it can no longer be sold.' };
});

// --- Subscriptions -----------------------------------------------------------------------------

export const createSubscription = action(async (data, key) => {
  const expiresAt = isoOrUndefined(data, 'expiresAt');
  const subscription = await apiSend<{ id: string }>(
    'POST',
    '/admin/subscriptions',
    {
      tenantLinkId: required(data, 'tenantLinkId'),
      planVersionId: required(data, 'planVersionId'),
      start: required(data, 'start'),
      ...(expiresAt !== undefined && { expiresAt }),
      ...(formString(data, 'reason') !== undefined && { reason: formString(data, 'reason') }),
    },
    key,
  );
  const customerId = formString(data, 'customerId');
  if (customerId !== undefined) redirect(`/customers/${customerId}?done=subscription-started`);
  redirect(`/subscriptions/${subscription.id}`);
});

export const transitionSubscription = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  const expiresAt = isoOrUndefined(data, 'expiresAt');
  await apiSend(
    'POST',
    `/admin/subscriptions/${id}/transitions`,
    {
      event: required(data, 'event'),
      expectedVersion: Number(required(data, 'version')),
      ...(expiresAt !== undefined && { expiresAt }),
      ...(formString(data, 'reason') !== undefined && { reason: formString(data, 'reason') }),
    },
    key,
  );
  revalidatePath(`/subscriptions/${id}`);
  return { message: 'Done.' };
});

export const changePlan = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  await apiSend(
    'POST',
    `/admin/subscriptions/${id}/plan`,
    {
      planVersionId: required(data, 'planVersionId'),
      expectedVersion: Number(required(data, 'version')),
      ...(formString(data, 'reason') !== undefined && { reason: formString(data, 'reason') }),
    },
    key,
  );
  revalidatePath(`/subscriptions/${id}`);
  return { message: 'Plan changed.' };
});

// --- Licences and installations -----------------------------------------------------------------

export const issueLicence = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  const expiresAt = isoOrUndefined(data, 'expiresAt');
  await apiSend(
    'POST',
    `/admin/subscriptions/${id}/licences`,
    {
      installationRef: formString(data, 'installationRef') ?? null,
      ...(expiresAt !== undefined && { expiresAt }),
    },
    key,
  );
  revalidatePath(`/subscriptions/${id}`);
  return { message: 'Licence issued. Download it from the list below.' };
});

export const revokeLicence = action(async (data, key) => {
  const subscriptionId = required(data, 'subscriptionId');
  await apiSend(
    'POST',
    `/admin/licences/${required(data, 'licenceId')}/revoke`,
    { reason: required(data, 'reason'), category: required(data, 'category') },
    key,
  );
  revalidatePath(`/subscriptions/${subscriptionId}`);
  return {
    message:
      'Revocation recorded. An offline installation applies it once it receives the new revocation list.',
  };
});

export const registerInstallation = action(async (data, key) => {
  const tenantLinkId = required(data, 'tenantLinkId');
  await apiSend(
    'POST',
    `/admin/tenants/${tenantLinkId}/installations`,
    { installationRef: required(data, 'installationRef') },
    key,
  );
  revalidatePath(`/customers/${required(data, 'customerId')}`);
  return { message: 'Installation registered.' };
});

export const activate = action(async (data, key) => {
  const issued = await apiSend<{ id: string; installationRef: string; expiresAt: string }>(
    'POST',
    '/admin/activations',
    { code: required(data, 'code') },
    key,
  );
  return {
    message: `Licence ${issued.id} issued for installation ${issued.installationRef}, valid to ${issued.expiresAt.slice(0, 10)}. Download it from the subscription.`,
  };
});

// --- The 17 Dec 2026 redesign: one-click actions on Home and the customer page --------------------

/** The page to show again after a one-click action: only a path of this portal. */
const backTo = (data: FormData): string => {
  const back = formString(data, 'back') ?? '/';
  return back.startsWith('/') && !back.startsWith('//') && !back.includes('\\') ? back : '/';
};

const months = (data: FormData, fallback: number): number => {
  const value = optionalNumber(data, 'months') ?? fallback;
  if (value < 1 || value > 60) throw new FormInputError('Choose a length of 1 to 60 months.');
  return value;
};

/**
 * "Payment received": a monthly payment the operator took, recorded by hand. Control has no payment
 * portal and moves no money. A paused app is resumed with it unless the form says otherwise.
 */
export const recordPayment = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  const paid = await apiSend<{ payment: { paidUntil: string | null } }>(
    'POST',
    `/admin/subscriptions/${id}/payments`,
    {
      expectedVersion: Number(required(data, 'version')),
      months: months(data, 1),
      resume: data.get('resume') !== 'no',
    },
    key,
  );
  revalidatePath(backTo(data));
  return {
    message: `Payment recorded. Paid until ${paid.payment.paidUntil?.slice(0, 10) ?? 'now'}.`,
  };
});

/**
 * Pause: the customer can still sign in and read everything but cannot change anything, and
 * nothing is deleted (SUSPENDED). Only ever done by the operator; nothing pauses by itself.
 */
export const pauseSubscription = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  await apiSend(
    'POST',
    `/admin/subscriptions/${id}/transitions`,
    {
      event: 'SUSPEND',
      expectedVersion: Number(required(data, 'version')),
      reason: formString(data, 'reason') ?? 'Paused: payment not received.',
    },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'Paused. The customer can read but not change anything until you resume.' };
});

/** Resume a paused app without recording a payment (for example, paused by mistake). */
export const resumeSubscription = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  await apiSend(
    'POST',
    `/admin/subscriptions/${id}/transitions`,
    {
      event: 'REACTIVATE',
      expectedVersion: Number(required(data, 'version')),
      ...(formString(data, 'reason') !== undefined && { reason: formString(data, 'reason') }),
    },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'Resumed.' };
});

/**
 * "Make it paid" (a trial becomes a paid term) and "Renew" (a new term from the end of the current
 * one, so renewing early loses nothing). On the customer's own server the licence is renewed with
 * it, for the same server, so the new setup file is ready to download.
 */
export const extendTerm = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  const event = required(data, 'event');
  if (event !== 'ACTIVATE' && event !== 'RENEW') throw new FormInputError('Unknown action.');
  const term = await apiSend<{ expiresAt: string | null; version: number }>(
    'POST',
    `/admin/subscriptions/${id}/transitions`,
    { event, expectedVersion: Number(required(data, 'version')), months: months(data, 12) },
    key,
  );
  const installationRef = formString(data, 'installationRef');
  if (installationRef !== undefined) {
    await apiSend(
      'POST',
      `/admin/subscriptions/${id}/licences`,
      { installationRef },
      key === undefined ? undefined : `${key}-licence`,
    );
  }
  revalidatePath(backTo(data));
  const until = term.expiresAt?.slice(0, 10) ?? '';
  return {
    message:
      installationRef === undefined
        ? `Done. Paid until ${until}.`
        : `Done. Licence renewed to ${until}: download the new setup file and send it to their IT team.`,
  };
});

/** A new app that could not be made: ask its product to try again. */
export const retryOnboarding = action(async (data, key) => {
  await apiSend('POST', `/admin/onboardings/${required(data, 'onboardingId')}/retry`, {}, key);
  revalidatePath(backTo(data));
  return { message: 'Asked for again.' };
});

/**
 * The last step of the five-step New customer: the request the steps built, sent as it is. The
 * API checks every field again and makes all of it, or nothing, in one transaction.
 */
export const createCustomer = action(async (data, key) => {
  let body: unknown;
  try {
    body = JSON.parse(required(data, 'payload'));
  } catch (error) {
    if (error instanceof FormInputError) throw error;
    throw new FormInputError('The form could not be read. Reload the page and try again.');
  }
  const result = await apiSend<{
    customerId: string;
    onboardings: unknown[];
    ownServer: unknown[];
  }>('POST', '/admin/customers/setup', body, key);
  const done =
    result.ownServer.length > 0
      ? 'ready-own-server'
      : result.onboardings.length > 0
        ? 'ready-cloud'
        : 'ready';
  redirect(`/customers/${result.customerId}?done=${done}`);
});
