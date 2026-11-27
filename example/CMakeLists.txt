cmake_minimum_required(VERSION 3.16)
project(controller_test_example VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT DEFINED YAZIT_COMM_DIR)
    set(YAZIT_COMM_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../comm-lib" CACHE PATH "Path to yazit comm-lib root")
endif()

add_subdirectory(${YAZIT_COMM_DIR} yazit-comm-build)

# Generated code needs only the IChannel interface.
add_library(controller_generated STATIC
    generated/controller/Controller_Robot_Motion.cpp
)
target_include_directories(controller_generated PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/generated/controller
)
target_link_libraries(controller_generated PUBLIC yazit-channel)

# The app picks the transport: the bundled TCP channels.
add_executable(controller_app controller_app.cpp)
target_link_libraries(controller_app PRIVATE controller_generated yazit-comm)
