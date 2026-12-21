cask "refract" do
  version "1.5.2"

  name "Refract"
  desc "Fast, open-source Minecraft launcher"
  homepage "https://refractmc.net"

  on_arm do
    url "https://github.com/RefractMC/Refract_MC/releases/download/v#{version}/Refract-macOS-arm64.dmg",
        verified: "github.com/RefractMC/Refract_MC/"
    sha256 "94072f81e933543b127c94ff45dd35949b1e66342161fba9428189a30a1f7a3c"
  end

  on_intel do
    url "https://github.com/RefractMC/Refract_MC/releases/download/v#{version}/Refract-macOS-x64.dmg",
        verified: "github.com/RefractMC/Refract_MC/"
    sha256 "6a1e59fd79754f2d4dc89dfb08af63ca69a34a32bae546a7e4734002bc8a8e84"
  end

  app "Refract.app"

  zap trash: [
    "~/Library/Application Support/com.refract",
    "~/Library/Preferences/com.refract.plist",
    "~/Library/Saved Application State/com.refract.savedState",
  ]
end
