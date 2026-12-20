const VAPID_PUBLIC_KEY = "BEODj4AVoulQirq0IqRtaci5sIOmhbEnIYFsYQQZ1cPTvkIahnYjcJA9tcbvJZ_75ydqrSfTZnje2NmY_JozPM0";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

async function enablePushNotifications(supabaseClient) {
  const { data: { user } } = await supabaseClient.auth.getUser();
  if (!user) return alert("Please sign in first to enable notifications.");

  const permission = await Notification.requestPermission();
  if (permission !== "granted") return alert("Notification permission denied.");

  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;

  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
  });

  const subJson = subscription.toJSON();

  const { error } = await supabaseClient
    .from("push_subscriptions")
    .upsert({
      user_id: user.id,
      endpoint: subJson.endpoint,
      p256dh: subJson.keys.p256dh,
      auth: subJson.keys.auth
    }, { onConflict: "endpoint" });

  if (error) {
    console.error("Failed to save subscription:", error);
  } else {
    alert("Push notifications enabled for your account!");
  }
}
