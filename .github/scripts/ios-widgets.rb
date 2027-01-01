# Run in app/. Adds the iPhone widgets (native/ios/) to an Xcode project.
#   ruby ios-widgets.rb app <version>   the shell app: the page bridge, the widget extension, the UI test
#   ruby ios-widgets.rb gallery         a project of its own that only draws the widgets (review pictures)
require 'xcodeproj'
require 'fileutils'

mode, version = ARGV
src = 'native/ios'
swift = ->(dir) { Dir["#{src}/#{dir}/*.swift"].sort }

add = lambda do |project, target, group, files|
  files.each do |f|
    ref = group.files.find { |x| x.path == File.expand_path(f) } || group.new_reference(File.expand_path(f))
    f.end_with?('.swift') ? target.source_build_phase.add_file_reference(ref) : target.resources_build_phase.add_file_reference(ref)
  end
end
settings = ->(target, hash) { target.build_configurations.each { |c| c.build_settings.merge!(hash) } }
common = { 'SWIFT_VERSION' => '5.0', 'IPHONEOS_DEPLOYMENT_TARGET' => '17.0', 'TARGETED_DEVICE_FAMILY' => '1,2', 'CODE_SIGN_STYLE' => 'Manual',
           'CURRENT_PROJECT_VERSION' => '1', 'MARKETING_VERSION' => version || '1.0', 'PRODUCT_NAME' => '$(TARGET_NAME)' }

if mode == 'gallery'
  FileUtils.mkdir_p('ios-gallery')
  assets = 'ios-gallery/Assets.xcassets'
  system('node', '../.github/scripts/ios-widget-assets.mjs', assets) || abort('assets')
  project = Xcodeproj::Project.new('ios-gallery/Gallery.xcodeproj')
  t = project.new_target(:application, 'Gallery', :ios, '17.0')
  add.(project, t, project.new_group('Gallery'), swift.('Shared') + swift.('Widgets').reject { |f| f.end_with?('/Bundle.swift') } + swift.('Gallery') + [assets])
  settings.(t, common.merge('PRODUCT_BUNDLE_IDENTIFIER' => 'com.kaisflow.gallery', 'GENERATE_INFOPLIST_FILE' => 'YES', 'INFOPLIST_KEY_UILaunchScreen_Generation' => 'YES',
                            'ASSETCATALOG_COMPILER_APPICON_NAME' => '', 'CODE_SIGNING_ALLOWED' => 'NO'))
  project.save
  exit
end

root = 'ios/App'
assets = "#{root}/KfWidgets/Assets.xcassets"
system('node', '../.github/scripts/ios-widget-assets.mjs', assets) || abort('assets')
project = Xcodeproj::Project.open("#{root}/App.xcodeproj")
app = project.targets.find { |t| t.name == 'App' } || abort('the Capacitor template lost its App target')
group = project.new_group('KaisFlow')
entitlements = File.expand_path("#{src}/App.entitlements")

ring = "#{src}/App/kf-ring.wav" # the loud ring names it: without the file iOS rings with its own sound
abort('kf-ring.wav is missing') unless File.exist?(ring)
# The notification sound packs, under the names the page gives them (notifications/sounds.ts soundName): iOS looks beside the app only.
FileUtils.mkdir_p("#{root}/KfSounds")
sounds = Dir['public/notification-sounds/*/*.wav'].sort.map do |f|
  "#{root}/KfSounds/kf_#{File.basename(File.dirname(f))}_#{File.basename(f)}".tap { |to| FileUtils.cp(f, to) }
end
abort('the notification sounds moved') if sounds.empty?
add.(project, app, group, swift.('Shared') + swift.('App') + [ring] + sounds)
settings.(app, 'IPHONEOS_DEPLOYMENT_TARGET' => '17.0', 'CODE_SIGN_ENTITLEMENTS' => entitlements)

# One extension for every widget: a free Apple ID gets 10 app IDs a week, and an extension takes one.
ext = project.new_target(:app_extension, 'KfWidgets', :ios, '17.0')
add.(project, ext, group, swift.('Shared') + swift.('Widgets') + [assets])
settings.(ext, common.merge('PRODUCT_BUNDLE_IDENTIFIER' => 'com.kaisflow.garden.widgets', 'INFOPLIST_FILE' => File.expand_path("#{src}/Widgets/Info.plist"),
                            'CODE_SIGN_ENTITLEMENTS' => entitlements, 'APPLICATION_EXTENSION_API_ONLY' => 'YES', 'ASSETCATALOG_COMPILER_APPICON_NAME' => '', 'SKIP_INSTALL' => 'YES',
                            'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']))
app.add_dependency(ext)
embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
embed.add_file_reference(ext.product_reference).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

test = project.new_target(:ui_test_bundle, 'KfUITests', :ios, '17.0')
add.(project, test, group, swift.('UITests'))
test.add_dependency(app)
settings.(test, common.merge('PRODUCT_BUNDLE_IDENTIFIER' => 'com.kaisflow.uitests', 'GENERATE_INFOPLIST_FILE' => 'YES', 'TEST_TARGET_NAME' => 'App'))
project.save

scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(app, test)
scheme.save_as(project.path, 'App', true)

# The page's controller is ours (native/ios/App): the template makes Capacitor's own in code.
scene = "#{root}/App/SceneDelegate.swift"
code = File.read(scene)
abort('the Capacitor template changed: SceneDelegate no longer makes the page') unless code.include?('= CAPBridgeViewController()')
File.write(scene, code.sub('= CAPBridgeViewController()', '= KfViewController()'))

delegate = "#{root}/App/AppDelegate.swift"
code = File.read(delegate)
launch = %r{^( +// Override point for customization after application launch\.)(\r?\n)([ \t]+)return true(?=\r?$)}
abort('the Capacitor template changed: AppDelegate lost its launch anchor') unless code.match?(launch)
File.write(delegate, code.sub(launch, '\1\2\3RoundKeeper.shared.launch()\2\3return true'))
