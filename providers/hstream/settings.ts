import { ProviderContext, SettingsField } from "../types";

export const getSettingsSchema = async function ({
  providerContext,
}: {
  providerContext: ProviderContext;
}): Promise<SettingsField[]> {
  return [
    {
      type: "text",
      key: "baseUrlOverride",
      label: "Custom Domain / Mirror URL",
      placeholder: "https://hstream.moe",
      description: "Override the canonical domain if blocked or changed.",
    },
    {
      type: "select",
      key: "preferredQuality",
      label: "Preferred Stream Quality",
      defaultValue: "1080p",
      options: [
        { label: "4K UHD (2160p)", value: "2160p" },
        { label: "1080p FHD", value: "1080p" },
        { label: "720p HD", value: "720p" },
      ],
      description: "Default quality resolution to prioritize when playing.",
    },
    {
      type: "toggle",
      key: "preferAsiaCdn",
      label: "Prefer Asia CDN",
      defaultValue: false,
      description: "Prioritize Asia CDN mirrors when available.",
    },
  ];
};
