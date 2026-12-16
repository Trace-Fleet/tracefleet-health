cmake_minimum_required(VERSION 3.21)
project(fleet-health LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

find_package(Qt6 REQUIRED COMPONENTS Core Gui Network Qml Quick QuickControls2 DBus Test)

# Everything but main.cpp, shared by the app and the tests, so each source
# compiles once and a new file in src/ needs no line here.
file(GLOB fleet-health_sources CONFIGURE_DEPENDS src/*.cpp src/*.h)
list(REMOVE_ITEM fleet-health_sources ${CMAKE_SOURCE_DIR}/src/main.cpp)
add_library(fleet-health_core STATIC ${fleet-health_sources})
target_include_directories(fleet-health_core PUBLIC src)
target_link_libraries(fleet-health_core PUBLIC
  Qt6::Core Qt6::Gui Qt6::Network Qt6::Qml Qt6::Quick Qt6::QuickControls2 Qt6::DBus)
target_compile_options(fleet-health_core PUBLIC -Wall -Wextra)

add_executable(fleet-health src/main.cpp src/resources.qrc)
target_link_libraries(fleet-health PRIVATE fleet-health_core)

# The tests load the real Main.qml, so they carry the resources too.
enable_testing()
add_executable(fleet-health_tests tests/fleet-health_tests.cpp src/resources.qrc)
target_link_libraries(fleet-health_tests PRIVATE fleet-health_core Qt6::Test)
add_test(NAME fleet-health_tests COMMAND fleet-health_tests)
set_tests_properties(fleet-health_tests PROPERTIES ENVIRONMENT QT_QPA_PLATFORM=offscreen)

# `cmake --install build --prefix ~/.local` puts the app in the launcher
# before it is packaged; a package installs the same files under /usr.
include(GNUInstallDirs)
install(TARGETS fleet-health RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})
install(FILES share/fleet-health.desktop DESTINATION ${CMAKE_INSTALL_DATADIR}/applications)
install(FILES share/fleet-health.svg DESTINATION ${CMAKE_INSTALL_DATADIR}/icons/hicolor/scalable/apps)
install(FILES LICENSE DESTINATION ${CMAKE_INSTALL_DATADIR}/licenses/fleet-health)
