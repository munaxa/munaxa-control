'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { ApiError, apiSend } from '@/lib/api';
import { formString, toMinor } from '@/lib/format';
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
      message: `Key stored in AWS secret ${issued.delivered.secretName} (version ${issued.delivered.versionId.slice(0, 8)}). The app uses it from its next start. Withdraw the old key once it does.`,
    };
  }
  return {
    message: 'Copy this key now. It is not stored and cannot be shown again.',
    secret: issued.token,
  };
});

export const revokeCredential = action(async (data, key) => {
  await apiSend('POST', `/admin/credentials/${required(data, 'credentialId')}/revoke`, {}, key);
  revalidatePath('/deployments');
  return { message: 'Key withdrawn. The app server is refused from its next request.' };
});

// --- Plans --------------------------------------------------------------------------------------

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

/**
 * Add an app (owner, 20 Dec 2026): the same steps as New customer for a customer who already
 * exists, sent as one request. Cloud apps join the organisation the customer already has.
 */
export const addAppsGuided = action(async (data, key) => {
  const customerId = required(data, 'customerId');
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) throw new FormInputError('Unknown customer.');
  let body: unknown;
  try {
    body = JSON.parse(required(data, 'payload'));
  } catch (error) {
    if (error instanceof FormInputError) throw error;
    throw new FormInputError('The form could not be read. Reload the page and try again.');
  }
  const result = await apiSend<{ onboardings: unknown[]; ownServer: unknown[] }>(
    'POST',
    `/admin/customers/${customerId}/apps`,
    body,
    key,
  );
  const done =
    result.ownServer.length > 0
      ? 'ready-own-server'
      : result.onboardings.length > 0
        ? 'added-cloud'
        : 'apps-added';
  redirect(`/customers/${customerId}?done=${done}`);
});

/** "Change plan" on an app card: another plan on sale for the same app. The term stays. */
export const changePlanTo = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  await apiSend(
    'POST',
    `/admin/subscriptions/${id}/plan`,
    {
      planVersionId: required(data, 'planVersionId'),
      expectedVersion: Number(required(data, 'version')),
    },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'Plan changed. The contract end date is the same.' };
});

/** "Change how they pay": every month (Payment received each month) or once for the contract. */
export const setPaymentSchedule = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  const schedule = required(data, 'schedule');
  if (schedule !== 'MONTHLY' && schedule !== 'UPFRONT') throw new FormInputError('Choose how.');
  await apiSend(
    'PUT',
    `/admin/subscriptions/${id}/payment-schedule`,
    { expectedVersion: Number(required(data, 'version')), schedule },
    key,
  );
  revalidatePath(backTo(data));
  return {
    message:
      schedule === 'MONTHLY'
        ? 'Saved: they pay every month. Press Payment received each time they pay.'
        : 'Saved: they pay once for the contract.',
  };
});

/**
 * "End this app": the subscription is cancelled for good. The customer keeps export-only access;
 * in the cloud its data is deleted 90 days later (terms of use, section 3), on its own server
 * nothing is deleted. Always with a reason, kept in History.
 */
export const endApp = action(async (data, key) => {
  const id = required(data, 'subscriptionId');
  const reason = required(data, 'reason');
  if (reason.length < 3) throw new FormInputError('Say why, in a few words.');
  await apiSend(
    'POST',
    `/admin/subscriptions/${id}/transitions`,
    { event: 'CANCEL', expectedVersion: Number(required(data, 'version')), reason },
    key,
  );
  revalidatePath(backTo(data));
  return {
    message:
      formString(data, 'own') === 'true'
        ? 'Ended. They can still read and export what they have.'
        : 'Ended. They can export for 90 days; then their data is deleted. Reminders go to the customer email 30 and 7 days before.',
  };
});

// --- Data after cancelling (terms of use, section 3) ------------------------------------------

/** "Keep the data": the law requires it, or a legal claim is open. Nothing is deleted until released. */
export const holdDeletion = action(async (data, key) => {
  const reason = required(data, 'reason');
  if (reason.length < 3) throw new FormInputError('Say why, in a few words.');
  await apiSend(
    'POST',
    `/admin/deletions/${required(data, 'deletionId')}/hold`,
    { reason, expectedVersion: Number(required(data, 'version')) },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'Kept. Nothing is deleted until you stop keeping it.' };
});

export const releaseDeletion = action(async (data, key) => {
  await apiSend(
    'POST',
    `/admin/deletions/${required(data, 'deletionId')}/release`,
    { expectedVersion: Number(required(data, 'version')) },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'No longer kept. The data is deleted on its date.' };
});

/** "Delete the data early": the customer asked in writing. Waits 48 hours, can be undone. */
export const deleteDataNow = action(async (data, key) => {
  const reason = required(data, 'reason');
  if (reason.length < 3) throw new FormInputError('Say which letter or email asked for it.');
  await apiSend(
    'POST',
    `/admin/deletions/${required(data, 'deletionId')}/delete-now`,
    { reason, expectedVersion: Number(required(data, 'version')) },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'Their data is deleted in 48 hours. The customer was emailed.' };
});

/** "Undo early deletion": the old date comes back. */
export const undoDeleteDataNow = action(async (data, key) => {
  await apiSend(
    'POST',
    `/admin/deletions/${required(data, 'deletionId')}/undo-delete-now`,
    { expectedVersion: Number(required(data, 'version')) },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'Undone. Their data keeps its old date.' };
});

/** "We told them another way": no email reached them. */
export const markDeletionTold = action(async (data, key) => {
  const how = required(data, 'how');
  if (how.length < 3) throw new FormInputError('Say how and when you told them.');
  await apiSend(
    'POST',
    `/admin/deletions/${required(data, 'deletionId')}/told`,
    { how, expectedVersion: Number(required(data, 'version')) },
    key,
  );
  revalidatePath(backTo(data));
  return { message: 'Recorded. Their data is deleted at least 7 days from today.' };
});

/**
 * "Their server moved" with its own installation ID: the new server is registered and a licence
 * made for it, so the setup file downloaded next carries it.
 */
export const moveServer = action(async (data, key) => {
  const tenantLinkId = required(data, 'tenantLinkId');
  const subscriptionId = required(data, 'subscriptionId');
  const installationRef = required(data, 'installationRef');
  await apiSend('POST', `/admin/tenants/${tenantLinkId}/installations`, { installationRef }, key);
  await apiSend(
    'POST',
    `/admin/subscriptions/${subscriptionId}/licences`,
    { installationRef },
    key === undefined ? undefined : `${key}-licence`,
  );
  revalidatePath(backTo(data));
  return {
    message: 'New server registered and its licence made: download the setup file and send it.',
  };
});

/** "Paste an activation code" from an app card or the own-server list. */
export const activateCode = action(async (data, key) => {
  const issued = await apiSend<{ installationRef: string; expiresAt: string }>(
    'POST',
    '/admin/activations',
    { code: required(data, 'code') },
    key,
  );
  revalidatePath(backTo(data));
  return {
    message: `Licence made for their server, valid to ${issued.expiresAt.slice(0, 10)}. Download the setup file and send it.`,
  };
});

/** "Withdraw a licence" (from Licence history): recorded as revoked, with why. */
export const withdrawLicence = action(async (data, key) => {
  await apiSend(
    'POST',
    `/admin/licences/${required(data, 'licenceId')}/revoke`,
    { reason: required(data, 'reason'), category: required(data, 'category') },
    key,
  );
  revalidatePath(backTo(data));
  return {
    message:
      'Withdrawn. A server that is offline stops accepting it once it gets the new list of withdrawn licences.',
  };
});

/** "Edit details" of a customer: name, legal name, country and contact email. */
export const editCustomer = action(async (data, key) => {
  const id = required(data, 'customerId');
  const country = formString(data, 'country');
  await apiSend(
    'PATCH',
    `/admin/customers/${id}`,
    {
      expectedVersion: Number(required(data, 'version')),
      name: required(data, 'name'),
      ...(formString(data, 'legalName') !== undefined && {
        legalName: formString(data, 'legalName'),
      }),
      ...(country !== undefined && { country: country.toUpperCase() }),
      ...(formString(data, 'contactEmail') !== undefined && {
        contactEmail: formString(data, 'contactEmail'),
      }),
    },
    key,
  );
  revalidatePath(`/customers/${id}`);
  return { message: 'Saved.' };
});

/**
 * "Save and sell" (owner, 20 Dec 2026): a plan's terms changed and on sale at once, in one step.
 * Customers who bought earlier terms keep them. A new plan is made first when there is none.
 */
export const savePlan = action(async (data, key) => {
  const product = required(data, 'product');
  const currency = formString(data, 'currency')?.toUpperCase() ?? null;
  const price = toMinor(formString(data, 'price'), currency);
  if (Number.isNaN(price)) throw new FormInputError('The price must be a number, like 149.');
  const terms = {
    ...readTerms(product, data),
    priceMinor: price,
    currency: price === null ? null : currency,
    billingPeriod: formString(data, 'billingPeriod') ?? null,
    trialDays: optionalNumber(data, 'trialDays') ?? 0,
    graceDays: optionalNumber(data, 'graceDays') ?? 14,
  };
  let planId = formString(data, 'planId');
  if (planId === undefined) {
    const name = required(data, 'name');
    const plan = await apiSend<{ id: string }>(
      'POST',
      '/admin/plans',
      {
        product,
        code: planCode(product, name),
        name,
        ...(formString(data, 'description') !== undefined && {
          description: formString(data, 'description'),
        }),
      },
      key,
    );
    planId = plan.id;
  }
  await apiSend(
    'POST',
    `/admin/plans/${planId}/sell`,
    terms,
    key === undefined ? undefined : `${key}-sell`,
  );
  revalidatePath('/plans');
  redirect(`/plans?done=${formString(data, 'planId') === undefined ? 'created' : 'saved'}`);
});

/** "Stop selling": no new customer can be sold the plan; those who have it keep it. */
export const stopSelling = action(async (data, key) => {
  await apiSend('POST', `/admin/plans/${required(data, 'planId')}/stop-selling`, {}, key);
  revalidatePath('/plans');
  return { message: 'Not sold any more. Customers who have it keep it.' };
});

/** A plan's short code, made from its app and name ("Work Business" → "work-business"). */
function planCode(product: string, name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const base = slug.startsWith(product) ? slug : `${product}-${slug}`;
  return /^[a-z][a-z0-9._-]*$/.test(base) ? base : `${product}-plan`;
}
