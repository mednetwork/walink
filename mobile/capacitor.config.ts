import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "ma.walink.wallet",
  appName: "Walink Wallet",
  webDir: "www",
  server: {
    url: "https://wclient.walink.ma/wallet",
    cleartext: false,
    allowNavigation: ["wclient.walink.ma", "wjoin.walink.ma"],
    errorPath: "index.html",
  },
  ios: {
    contentInset: "automatic",
    allowsLinkPreview: false,
    scrollEnabled: true,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: "#EFEAE4",
      showSpinner: false,
    },
    StatusBar: {
      style: "LIGHT",
      backgroundColor: "#EFEAE4",
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },
};

export default config;
