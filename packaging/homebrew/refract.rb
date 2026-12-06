cask "refract" do
  version "1.5.1"

  name "Refract"
  desc "Fast, open-source Minecraft launcher"
  homepage "https://refractmc.net"

  on_arm do
    url "https://github.com/RefractMC/Refract_MC/releases/download/v#{version}/Refract-macOS-arm64.dmg",
        verified: "github.com/RefractMC/Refract_MC/"
    sha256 "9a9bd052d53c6cd60714612a5dd3096535d1f3dc168987a25310a9c6d314827b"
  end

  on_intel do
    url "https://github.com/RefractMC/Refract_MC/releases/download/v#{version}/Refract-macOS-x64.dmg",
        verified: "github.com/RefractMC/Refract_MC/"
    sha256 "1ba033149331764cb9e94cca3e6cdaf1a61388803e7a2fffb7497edb1efa9f70"
  end

  app "Refract.app"

  zap trash: [
    "~/Library/Application Support/com.refract",
    "~/Library/Preferences/com.refract.plist",
    "~/Library/Saved Application State/com.refract.savedState",
  ]
end
