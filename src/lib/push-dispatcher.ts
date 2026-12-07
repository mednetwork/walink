import {
  pushGoogleWalletUpdate,
  type CustomerPassModel,
  type MerchantPassModel,
} from "@/lib/google-wallet";
import {
  sendApplePassUpdate,
  sendApplePassUpdatesBatch,
} from "@/lib/apple-wallet";
import { dispatchNativePushBatch } from "@/lib/native-push";
import { sendWebPushToCustomer } from "@/lib/web-push";
import { getWalletUrl } from "@/lib/urls";
import { runWithBoundedConcurrency } from "@/lib/utils";

export interface PushDispatchCustomer extends CustomerPassModel {
  applePushToken?: string | null;
  pushSubscription?: string | null;
}

export interface UnifiedPushJob {
  customer: PushDispatchCustomer;
  merchant: MerchantPassModel;
  title: string;
  body: string;
  tag?: string;
  locale?: string;
}

async function dispatchPassAndWebChannels(
  job: UnifiedPushJob,
  options?: { skipApplePass?: boolean }
): Promise<void> {
  const { customer, merchant, title, body, tag, locale = "ar" } = job;
  const tasks: Array<Promise<unknown>> = [
    pushGoogleWalletUpdate(customer, merchant, title, body, locale),
  ];

  if (!options?.skipApplePass && customer.applePushToken) {
    tasks.push(sendApplePassUpdate(customer.applePushToken));
  }

  if (customer.pushSubscription) {
    tasks.push(
      sendWebPushToCustomer({
        customerId: customer.id,
        pushSubscription: customer.pushSubscription,
        title,
        body,
        url: getWalletUrl(locale, { store: customer.passSerial }),
        tag,
      })
    );
  }

  await Promise.allSettled(tasks);
}

/**
 * Dispatches real-time lock-screen alerts across Google Wallet, Apple Wallet APNs,
 * cryptographic Web Push (Service Worker), and Native Mobile App Push (iOS APNs / Android FCM).
 */
export async function dispatchCustomerLockScreenPush(
  job: UnifiedPushJob
): Promise<void> {
  const { customer, title, body, tag, locale = "ar" } = job;
  const targetUrl = `/wallet?store=${encodeURIComponent(customer.passSerial)}&lang=${encodeURIComponent(locale)}`;

  await Promise.allSettled([
    dispatchPassAndWebChannels(job),
    dispatchNativePushBatch([
      {
        phone: customer.phone,
        payload: {
          title,
          body,
          url: targetUrl,
          tag,
        },
      },
    ]),
  ]);
}

/**
 * Dispatches multi-channel lock-screen notifications in bounded concurrent chunks,
 * batching native mobile device queries into a single database lookup.
 */
export async function dispatchBatchLockScreenPushes(
  jobs: UnifiedPushJob[],
  concurrency: number = 10
): Promise<void> {
  if (jobs.length === 0) return;

  const nativeEntries = jobs.map((job) => {
    const locale = job.locale || "ar";
    return {
      phone: job.customer.phone,
      payload: {
        title: job.title,
        body: job.body,
        url: `/wallet?store=${encodeURIComponent(job.customer.passSerial)}&lang=${encodeURIComponent(locale)}`,
        tag: job.tag,
      },
    };
  });

  const appleTokens: string[] = [];
  for (const job of jobs) {
    if (job.customer.applePushToken) {
      appleTokens.push(job.customer.applePushToken);
    }
  }

  await Promise.allSettled([
    runWithBoundedConcurrency(jobs, concurrency, async (job) => {
      await dispatchPassAndWebChannels(job, { skipApplePass: true });
    }),
    appleTokens.length > 0
      ? sendApplePassUpdatesBatch(appleTokens, concurrency)
      : Promise.resolve(0),
    dispatchNativePushBatch(nativeEntries),
  ]);
}
